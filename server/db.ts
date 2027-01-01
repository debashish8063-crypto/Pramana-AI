import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.ts";

let dbInstance: DatabaseSync | null = null;

export function getDb(customPath?: string): DatabaseSync {
  if (customPath) {
    const dir = path.dirname(customPath);
    if (customPath !== ":memory:" && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const isolated = new DatabaseSync(customPath);
    initializeSchema(isolated);
    return isolated;
  }

  if (!dbInstance) {
    const dir = path.dirname(config.dbPath);
    if (config.dbPath !== ":memory:" && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    dbInstance = new DatabaseSync(config.dbPath);
    initializeSchema(dbInstance);
  }
  return dbInstance;
}

export function setDbForTests(testDb: DatabaseSync | null) {
  dbInstance = testDb;
}

function safeAddColumn(db: DatabaseSync, table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initializeSchema(db: DatabaseSync) {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner',
      org_id TEXT,
      default_workspace_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS org_memberships (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'viewer',
      team_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(org_id, user_id),
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS org_invitations (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE,
      role TEXT NOT NULL DEFAULT 'editor',
      invited_by TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      org_id TEXT,
      workspace_id TEXT,
      visibility TEXT NOT NULL DEFAULT 'workspace',
      source_type TEXT NOT NULL DEFAULT 'upload',
      source_ref TEXT,
      version_number INTEGER NOT NULL DEFAULT 1,
      doc_version_label TEXT,
      title TEXT NOT NULL,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      mime_type TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processing',
      error_message TEXT,
      page_count INTEGER NOT NULL DEFAULT 1,
      char_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      embedding_model TEXT NOT NULL,
      is_sample INTEGER NOT NULL DEFAULT 0,
      raw_text TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      org_id TEXT,
      user_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      version_label TEXT,
      sha256 TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      char_count INTEGER NOT NULL,
      chunk_count INTEGER NOT NULL,
      change_note TEXT,
      raw_text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS document_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      org_id TEXT,
      workspace_id TEXT,
      visibility TEXT NOT NULL DEFAULT 'workspace',
      chunk_index INTEGER NOT NULL,
      page_number INTEGER NOT NULL DEFAULT 1,
      section_title TEXT,
      content TEXT NOT NULL,
      token_estimate INTEGER NOT NULL,
      embedding_json TEXT NOT NULL,
      embedding_dim INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      org_id TEXT,
      title TEXT NOT NULL,
      document_scope_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (document_scope_id) REFERENCES documents(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      org_id TEXT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      related_entities_json TEXT NOT NULL DEFAULT '[]',
      conflicts_json TEXT NOT NULL DEFAULT '[]',
      uncertainty_warning TEXT,
      retrieval_ms INTEGER NOT NULL DEFAULT 0,
      generation_ms INTEGER NOT NULL DEFAULT 0,
      total_ms INTEGER NOT NULL DEFAULT 0,
      grounded INTEGER NOT NULL DEFAULT 1,
      model TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Knowledge Graph Intelligence
    CREATE TABLE IF NOT EXISTS graph_entities (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      description TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(org_id, normalized_name, entity_type),
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS graph_relationships (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      source_entity_id TEXT NOT NULL,
      target_entity_id TEXT NOT NULL,
      relation_type TEXT NOT NULL,
      document_id TEXT NOT NULL,
      page_number INTEGER NOT NULL DEFAULT 1,
      section_title TEXT,
      evidence_excerpt TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.85,
      created_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (source_entity_id) REFERENCES graph_entities(id) ON DELETE CASCADE,
      FOREIGN KEY (target_entity_id) REFERENCES graph_entities(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    -- Contradiction & Outdated Info Detection (Trust Center)
    CREATE TABLE IF NOT EXISTS contradictions (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      conflict_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium',
      summary TEXT NOT NULL,
      doc_a_id TEXT NOT NULL,
      doc_a_title TEXT NOT NULL,
      doc_a_version TEXT,
      doc_a_excerpt TEXT NOT NULL,
      doc_b_id TEXT NOT NULL,
      doc_b_title TEXT NOT NULL,
      doc_b_version TEXT,
      doc_b_excerpt TEXT NOT NULL,
      contextual_note TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      review_note TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (doc_a_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (doc_b_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    -- Change Impact Analysis
    CREATE TABLE IF NOT EXISTS change_impacts (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      document_title TEXT NOT NULL,
      from_version INTEGER NOT NULL,
      to_version INTEGER NOT NULL,
      summary TEXT NOT NULL,
      diff_json TEXT NOT NULL,
      changed_entities_json TEXT NOT NULL DEFAULT '[]',
      impacted_docs_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending_review',
      review_note TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    -- Incident Intelligence
    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      document_id TEXT,
      title TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'sev-2',
      status TEXT NOT NULL DEFAULT 'investigating',
      occurred_at TEXT,
      affected_services_json TEXT NOT NULL DEFAULT '[]',
      timeline_json TEXT NOT NULL DEFAULT '[]',
      evidence_findings_json TEXT NOT NULL DEFAULT '[]',
      hypotheses_json TEXT NOT NULL DEFAULT '[]',
      investigation_steps_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL
    );

    -- Project Memory & Decision Intelligence
    CREATE TABLE IF NOT EXISTS project_decisions (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      document_id TEXT,
      record_type TEXT NOT NULL DEFAULT 'decision',
      project_name TEXT,
      title TEXT NOT NULL,
      rationale TEXT NOT NULL,
      alternatives_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      superseded_by TEXT,
      decided_at TEXT,
      evidence_excerpt TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL
    );

    -- Knowledge-to-Action Workflows
    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      template_id TEXT NOT NULL,
      template_name TEXT NOT NULL,
      title TEXT NOT NULL,
      input_prompt TEXT NOT NULL,
      document_scope_id TEXT,
      output_markdown TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      approval_note TEXT,
      approved_by TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- GitHub Intelligence
    CREATE TABLE IF NOT EXISTS github_connections (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      github_login TEXT NOT NULL,
      avatar_url TEXT,
      access_token TEXT NOT NULL,
      scope TEXT,
      connected_at TEXT NOT NULL,
      UNIQUE(org_id, user_id),
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS github_repositories (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      repo_full_name TEXT NOT NULL,
      default_branch TEXT NOT NULL DEFAULT 'main',
      description TEXT,
      is_private INTEGER NOT NULL DEFAULT 0,
      last_commit_sha TEXT,
      last_synced_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'connected',
      error_message TEXT,
      docs_ingested INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(org_id, repo_full_name),
      FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      org_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Backward-compatible additive migrations for existing DB files created before v2
  safeAddColumn(db, "users", "org_id", "TEXT");
  safeAddColumn(db, "users", "default_workspace_id", "TEXT");
  safeAddColumn(db, "documents", "org_id", "TEXT");
  safeAddColumn(db, "documents", "workspace_id", "TEXT");
  safeAddColumn(db, "documents", "visibility", "TEXT NOT NULL DEFAULT 'workspace'");
  safeAddColumn(db, "documents", "source_type", "TEXT NOT NULL DEFAULT 'upload'");
  safeAddColumn(db, "documents", "source_ref", "TEXT");
  safeAddColumn(db, "documents", "version_number", "INTEGER NOT NULL DEFAULT 1");
  safeAddColumn(db, "documents", "doc_version_label", "TEXT");
  safeAddColumn(db, "documents", "raw_text", "TEXT");
  safeAddColumn(db, "document_chunks", "org_id", "TEXT");
  safeAddColumn(db, "document_chunks", "workspace_id", "TEXT");
  safeAddColumn(db, "document_chunks", "visibility", "TEXT NOT NULL DEFAULT 'workspace'");
  safeAddColumn(db, "chat_sessions", "org_id", "TEXT");
  safeAddColumn(db, "chat_messages", "org_id", "TEXT");
  safeAddColumn(db, "chat_messages", "related_entities_json", "TEXT NOT NULL DEFAULT '[]'");
  safeAddColumn(db, "chat_messages", "conflicts_json", "TEXT NOT NULL DEFAULT '[]'");
  safeAddColumn(db, "chat_messages", "uncertainty_warning", "TEXT");
  safeAddColumn(db, "activity_logs", "org_id", "TEXT");

  // Indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_documents_org ON documents(org_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_chunks_user ON document_chunks(user_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_org ON document_chunks(org_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id, chunk_index);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON chat_sessions(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_graph_entities_org ON graph_entities(org_id, entity_type);
    CREATE INDEX IF NOT EXISTS idx_graph_rel_org ON graph_relationships(org_id, document_id);
    CREATE INDEX IF NOT EXISTS idx_contradictions_org ON contradictions(org_id, status);
    CREATE INDEX IF NOT EXISTS idx_impacts_org ON change_impacts(org_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_incidents_org ON incidents(org_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_decisions_org ON project_decisions(org_id, record_type);
    CREATE INDEX IF NOT EXISTS idx_workflows_org ON workflow_runs(org_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_org ON activity_logs(org_id, created_at DESC);
  `);

  // Auto-provision org + workspace for any pre-existing legacy users missing org_id
  const legacyUsers = db
    .prepare("SELECT id, email, full_name FROM users WHERE org_id IS NULL")
    .all() as Array<{ id: string; email: string; full_name: string }>;

  for (const user of legacyUsers) {
    ensureUserOrgWorkspace(db, user.id, user.full_name, user.email);
  }
}

export function ensureUserOrgWorkspace(
  db: DatabaseSync,
  userId: string,
  fullName: string,
  email: string
): { orgId: string; workspaceId: string } {
  const existing = db
    .prepare("SELECT org_id, default_workspace_id FROM users WHERE id = ?")
    .get(userId) as { org_id: string | null; default_workspace_id: string | null } | undefined;

  if (existing?.org_id && existing?.default_workspace_id) {
    return { orgId: existing.org_id, workspaceId: existing.default_workspace_id };
  }

  const now = new Date().toISOString();
  const orgId = existing?.org_id || crypto.randomUUID();
  const workspaceId = existing?.default_workspace_id || crypto.randomUUID();
  const baseSlug = email.split("@")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28) || "org";
  const slug = `${baseSlug}-${orgId.slice(0, 6)}`;

  if (!existing?.org_id) {
    db.prepare(`
      INSERT INTO organizations (id, name, slug, created_at) VALUES (?, ?, ?, ?)
    `).run(orgId, `${fullName.split(" ")[0] || "Pramana"}'s Organization`, slug, now);
  }

  if (!existing?.default_workspace_id) {
    db.prepare(`
      INSERT INTO workspaces (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)
    `).run(workspaceId, orgId, "Engineering Knowledge", "Primary shared organizational repository", now);
  }

  db.prepare(`
    INSERT OR IGNORE INTO org_memberships (id, org_id, user_id, role, created_at)
    VALUES (?, ?, ?, 'owner', ?)
  `).run(crypto.randomUUID(), orgId, userId, now);

  db.prepare("UPDATE users SET org_id = ?, default_workspace_id = ?, role = 'owner' WHERE id = ?").run(
    orgId,
    workspaceId,
    userId
  );

  // Backfill any pre-existing user rows into the new org/workspace
  db.prepare("UPDATE documents SET org_id = ?, workspace_id = ? WHERE user_id = ? AND org_id IS NULL").run(
    orgId,
    workspaceId,
    userId
  );
  db.prepare("UPDATE document_chunks SET org_id = ?, workspace_id = ? WHERE user_id = ? AND org_id IS NULL").run(
    orgId,
    workspaceId,
    userId
  );
  db.prepare("UPDATE chat_sessions SET org_id = ? WHERE user_id = ? AND org_id IS NULL").run(orgId, userId);
  db.prepare("UPDATE chat_messages SET org_id = ? WHERE user_id = ? AND org_id IS NULL").run(orgId, userId);
  db.prepare("UPDATE activity_logs SET org_id = ? WHERE user_id = ? AND org_id IS NULL").run(orgId, userId);

  return { orgId, workspaceId };
}

export function logActivity(
  db: DatabaseSync,
  userId: string,
  action: string,
  resourceType: string,
  resourceId: string | null,
  summary: string,
  orgId?: string | null
) {
  let resolvedOrgId = orgId ?? null;
  if (!resolvedOrgId) {
    const u = db.prepare("SELECT org_id FROM users WHERE id = ?").get(userId) as
      | { org_id: string | null }
      | undefined;
    resolvedOrgId = u?.org_id ?? null;
  }

  db.prepare(`
    INSERT INTO activity_logs (id, user_id, org_id, action, resource_type, resource_id, summary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    userId,
    resolvedOrgId,
    action,
    resourceType,
    resourceId,
    summary.slice(0, 400),
    new Date().toISOString()
  );
}
