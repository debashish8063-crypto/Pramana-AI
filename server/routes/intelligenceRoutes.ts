import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../auth.ts";
import { getDb, logActivity } from "../db.ts";
import { extractAndPersistGraphForDocument, getOrgKnowledgeGraph } from "../intelligence/graph.ts";
import { extractProjectMemoryFromDocument, formatDecisionRow } from "../intelligence/memory.ts";
import { executeWorkflow, formatWorkflowRun, WORKFLOW_TEMPLATES } from "../intelligence/workflows.ts";

const router = Router();
router.use(requireAuth);

// =========================================================================
// KNOWLEDGE GRAPH INTELLIGENCE
// =========================================================================
router.get("/graph", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const entityType = typeof req.query.entityType === "string" ? req.query.entityType : undefined;
  const documentId = typeof req.query.documentId === "string" ? req.query.documentId : undefined;
  const relationType = typeof req.query.relationType === "string" ? req.query.relationType : undefined;
  const search = typeof req.query.search === "string" ? req.query.search : undefined;

  const graph = getOrgKnowledgeGraph(db, req.user!.orgId, req.user!.id, {
    entityType,
    documentId,
    relationType,
    search,
  });

  res.json(graph);
});

router.post("/graph/extract/:documentId", requireRole("editor"), async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docId = String(req.params.documentId);
  const doc = db
    .prepare(
      "SELECT id, title, raw_text FROM documents WHERE id = ? AND org_id = ? AND status = 'ready'"
    )
    .get(docId, req.user!.orgId) as any;

  if (!doc || !doc.raw_text) {
    res.status(404).json({ error: "Ready document with extractable text not found." });
    return;
  }

  try {
    const result = await extractAndPersistGraphForDocument({
      db,
      orgId: req.user!.orgId,
      userId: req.user!.id,
      documentId: doc.id,
      documentTitle: doc.title,
      fullText: doc.raw_text,
    });
    logActivity(
      db,
      req.user!.id,
      "graph_extracted",
      "document",
      doc.id,
      `Extracted ${result.entitiesCount} entities and ${result.relationshipsCount} verified edges from "${doc.title}"`,
      req.user!.orgId
    );
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Knowledge graph extraction failed." });
  }
});

router.post("/graph/extract-all", requireRole("editor"), async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docs = db
    .prepare(
      `SELECT id, title, raw_text FROM documents
       WHERE org_id = ? AND status = 'ready' AND raw_text IS NOT NULL
         AND (visibility = 'workspace' OR user_id = ?)
       ORDER BY updated_at DESC
       LIMIT 15`
    )
    .all(req.user!.orgId, req.user!.id) as Array<any>;

  if (docs.length === 0) {
    res.json({ processedDocuments: 0, entitiesCount: 0, relationshipsCount: 0, rejectedUnsupported: 0 });
    return;
  }

  try {
    let entitiesCount = 0;
    let relationshipsCount = 0;
    let rejectedUnsupported = 0;

    for (const doc of docs) {
      const r = await extractAndPersistGraphForDocument({
        db,
        orgId: req.user!.orgId,
        userId: req.user!.id,
        documentId: doc.id,
        documentTitle: doc.title,
        fullText: doc.raw_text,
      });
      entitiesCount += r.entitiesCount;
      relationshipsCount += r.relationshipsCount;
      rejectedUnsupported += r.rejectedUnsupported;
    }

    logActivity(
      db,
      req.user!.id,
      "graph_extracted_all",
      "organization",
      req.user!.orgId,
      `Extracted graph across ${docs.length} documents (${relationshipsCount} verified relationships)`,
      req.user!.orgId
    );

    res.json({
      processedDocuments: docs.length,
      entitiesCount,
      relationshipsCount,
      rejectedUnsupported,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Bulk knowledge graph extraction failed." });
  }
});

// =========================================================================
// PROJECT MEMORY & DECISION INTELLIGENCE
// =========================================================================
router.get("/memory", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const recordType = typeof req.query.recordType === "string" ? req.query.recordType : "";
  const status = typeof req.query.status === "string" ? req.query.status : "";
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";

  const rows = db
    .prepare(
      `SELECT p.*, d.title AS document_title
       FROM project_decisions p
       LEFT JOIN documents d ON d.id = p.document_id
       WHERE p.org_id = ?
       ORDER BY COALESCE(p.decided_at, p.created_at) DESC`
    )
    .all(req.user!.orgId) as Array<any>;

  const records = rows
    .filter((r) => {
      if (recordType && recordType !== "all" && r.record_type !== recordType) return false;
      if (status && status !== "all" && r.status !== status) return false;
      if (!search) return true;
      return (
        r.title.toLowerCase().includes(search) ||
        r.rationale.toLowerCase().includes(search) ||
        (r.project_name || "").toLowerCase().includes(search)
      );
    })
    .map(formatDecisionRow);

  res.json({ records });
});

const createMemorySchema = z.object({
  recordType: z.enum(["decision", "requirement", "unresolved_issue", "milestone", "task"]),
  projectName: z.string().trim().min(1).max(100),
  title: z.string().trim().min(3).max(160),
  rationale: z.string().trim().min(3).max(800),
  alternatives: z.array(z.string().trim().max(160)).max(8).optional(),
  status: z.enum(["active", "superseded", "open", "resolved"]).optional(),
  decidedAt: z.string().trim().max(40).optional(),
  evidenceExcerpt: z.string().trim().max(400).optional(),
});

router.post("/memory", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const parsed = createMemorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid memory record." });
    return;
  }

  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO project_decisions (
      id, org_id, user_id, document_id, record_type, project_name, title,
      rationale, alternatives_json, status, decided_at, evidence_excerpt, created_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user!.orgId,
    req.user!.id,
    parsed.data.recordType,
    parsed.data.projectName,
    parsed.data.title,
    parsed.data.rationale,
    JSON.stringify(parsed.data.alternatives || []),
    parsed.data.status || "active",
    parsed.data.decidedAt || now.slice(0, 10),
    parsed.data.evidenceExcerpt || "Recorded manually in Project Memory.",
    now
  );

  logActivity(
    db,
    req.user!.id,
    "memory_created",
    "project_decision",
    id,
    `Added ${parsed.data.recordType}: "${parsed.data.title}"`,
    req.user!.orgId
  );

  const row = db.prepare("SELECT * FROM project_decisions WHERE id = ?").get(id);
  res.status(201).json({ record: formatDecisionRow(row) });
});

router.post("/memory/extract/:documentId", requireRole("editor"), async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const doc = db
    .prepare(
      "SELECT id, title, raw_text FROM documents WHERE id = ? AND org_id = ? AND status = 'ready'"
    )
    .get(String(req.params.documentId), req.user!.orgId) as any;

  if (!doc || !doc.raw_text) {
    res.status(404).json({ error: "Document with extractable text not found." });
    return;
  }

  try {
    const inserted = await extractProjectMemoryFromDocument({
      db,
      orgId: req.user!.orgId,
      userId: req.user!.id,
      documentId: doc.id,
      documentTitle: doc.title,
      fullText: doc.raw_text,
    });
    res.json({ extractedCount: inserted });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Project memory extraction failed." });
  }
});

router.post("/memory/extract-all", requireRole("editor"), async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docs = db
    .prepare(
      `SELECT id, title, raw_text FROM documents
       WHERE org_id = ? AND status = 'ready' AND raw_text IS NOT NULL
         AND (visibility = 'workspace' OR user_id = ?)
       ORDER BY updated_at DESC
       LIMIT 15`
    )
    .all(req.user!.orgId, req.user!.id) as Array<any>;

  try {
    let extractedCount = 0;
    for (const doc of docs) {
      extractedCount += await extractProjectMemoryFromDocument({
        db,
        orgId: req.user!.orgId,
        userId: req.user!.id,
        documentId: doc.id,
        documentTitle: doc.title,
        fullText: doc.raw_text,
      });
    }
    logActivity(
      db,
      req.user!.id,
      "memory_extracted_all",
      "organization",
      req.user!.orgId,
      `Extracted ${extractedCount} project memory records from ${docs.length} documents`,
      req.user!.orgId
    );
    res.json({ processedDocuments: docs.length, extractedCount });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Project memory extraction failed." });
  }
});

const patchMemorySchema = z.object({
  status: z.enum(["active", "superseded", "open", "resolved"]),
  supersededBy: z.string().trim().max(160).nullable().optional(),
});

router.patch("/memory/:id", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const parsed = patchMemorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid status update." });
    return;
  }

  const db = getDb();
  const id = String(req.params.id);
  const existing = db
    .prepare("SELECT id FROM project_decisions WHERE id = ? AND org_id = ?")
    .get(id, req.user!.orgId);
  if (!existing) {
    res.status(404).json({ error: "Record not found." });
    return;
  }

  db.prepare(
    "UPDATE project_decisions SET status = ?, superseded_by = ? WHERE id = ? AND org_id = ?"
  ).run(parsed.data.status, parsed.data.supersededBy ?? null, id, req.user!.orgId);

  const updated = db
    .prepare(
      `SELECT p.*, d.title AS document_title
       FROM project_decisions p
       LEFT JOIN documents d ON d.id = p.document_id
       WHERE p.id = ?`
    )
    .get(id);
  res.json({ record: formatDecisionRow(updated) });
});

router.delete("/memory/:id", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const del = db
    .prepare("DELETE FROM project_decisions WHERE id = ? AND org_id = ?")
    .run(String(req.params.id), req.user!.orgId);
  if (!del.changes) {
    res.status(404).json({ error: "Record not found." });
    return;
  }
  res.json({ ok: true });
});

// =========================================================================
// KNOWLEDGE-TO-ACTION WORKFLOW ENGINE
// =========================================================================
router.get("/workflows/templates", (_req, res) => {
  res.json({ templates: WORKFLOW_TEMPLATES });
});

router.get("/workflows/runs", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM workflow_runs WHERE org_id = ? ORDER BY updated_at DESC LIMIT 40")
    .all(req.user!.orgId) as Array<any>;

  res.json({ runs: rows.map(formatWorkflowRun) });
});

const runWorkflowSchema = z.object({
  templateId: z.string().trim().min(1),
  title: z.string().trim().max(140).optional(),
  inputPrompt: z.string().trim().max(2000).optional(),
  documentScopeId: z.string().uuid().nullable().optional(),
});

router.post("/workflows/run", requireRole("editor"), async (req: AuthenticatedRequest, res) => {
  const parsed = runWorkflowSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid workflow parameters." });
    return;
  }

  const db = getDb();
  try {
    const run = await executeWorkflow({
      db,
      orgId: req.user!.orgId,
      userId: req.user!.id,
      templateId: parsed.data.templateId,
      title: parsed.data.title,
      inputPrompt: parsed.data.inputPrompt,
      documentScopeId: parsed.data.documentScopeId,
    });
    logActivity(
      db,
      req.user!.id,
      "workflow_executed",
      "workflow",
      run.id,
      `Ran workflow "${run.templateName}" -> draft "${run.title}"`,
      req.user!.orgId
    );
    res.status(201).json({ run });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "Workflow execution failed." });
  }
});

const patchWorkflowSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  outputMarkdown: z.string().trim().min(1).max(40000).optional(),
  status: z.enum(["draft", "approved", "rejected"]).optional(),
  approvalNote: z.string().trim().max(500).optional(),
});

router.patch("/workflows/runs/:id", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const parsed = patchWorkflowSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid workflow update payload." });
    return;
  }

  const db = getDb();
  const id = String(req.params.id);
  const existing = db
    .prepare("SELECT * FROM workflow_runs WHERE id = ? AND org_id = ?")
    .get(id, req.user!.orgId) as any;

  if (!existing) {
    res.status(404).json({ error: "Workflow run not found." });
    return;
  }

  const now = new Date().toISOString();
  const nextStatus = parsed.data.status ?? existing.status;
  const approvedBy = nextStatus === "approved" || nextStatus === "rejected" ? req.user!.email : existing.approved_by;
  const approvedAt = nextStatus === "approved" || nextStatus === "rejected" ? now : existing.approved_at;

  db.prepare(`
    UPDATE workflow_runs
    SET title = ?, output_markdown = ?, status = ?, approval_note = ?,
        approved_by = ?, approved_at = ?, updated_at = ?
    WHERE id = ? AND org_id = ?
  `).run(
    parsed.data.title ?? existing.title,
    parsed.data.outputMarkdown ?? existing.output_markdown,
    nextStatus,
    parsed.data.approvalNote ?? existing.approval_note,
    approvedBy,
    approvedAt,
    now,
    id,
    req.user!.orgId
  );

  if (parsed.data.status && parsed.data.status !== existing.status) {
    logActivity(
      db,
      req.user!.id,
      "workflow_status_changed",
      "workflow",
      id,
      `Marked workflow "${existing.title}" as ${nextStatus}`,
      req.user!.orgId
    );
  }

  const updated = db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(id);
  res.json({ run: formatWorkflowRun(updated) });
});

router.delete("/workflows/runs/:id", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const del = db
    .prepare("DELETE FROM workflow_runs WHERE id = ? AND org_id = ?")
    .run(String(req.params.id), req.user!.orgId);
  if (!del.changes) {
    res.status(404).json({ error: "Workflow run not found." });
    return;
  }
  res.json({ ok: true });
});

export default router;
