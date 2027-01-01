import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export interface VectorRecord {
  id: string;
  documentId: string;
  userId: string;
  orgId: string;
  workspaceId?: string | null;
  visibility?: "workspace" | "private";
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  tokenEstimate: number;
  embedding: number[];
}

export interface VectorSearchResult {
  id: string;
  documentId: string;
  documentTitle: string;
  filename: string;
  fileType: string;
  sourceType: string;
  sourceRef: string | null;
  versionNumber: number;
  docVersionLabel: string | null;
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  score: number;
  vectorScore: number;
  lexicalScore: number;
  updatedAt: string;
}

export interface VectorSearchQuery {
  userId: string;
  orgId?: string | null;
  queryEmbedding: number[];
  queryText: string;
  topK: number;
  documentScopeId?: string | null;
  sourceTypeFilter?: string | null;
  minScore?: number;
}

export interface VectorStore {
  upsertChunks(records: VectorRecord[]): void;
  deleteByDocument(userId: string, documentId: string, orgId?: string | null): number;
  search(query: VectorSearchQuery): VectorSearchResult[];
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "what", "when", "where",
  "which", "how", "who", "whom", "why", "are", "was", "were", "have", "has",
  "had", "does", "did", "can", "could", "should", "would", "will", "about",
  "into", "your", "our", "their", "its", "there", "been", "being", "than",
  "then", "also", "only", "just", "over", "under", "between", "after", "before",
  "tell", "show", "give", "list", "explain", "describe", "please", "document",
  "documents", "according", "system", "does",
]);

function tokenizeForLexical(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s\-_./]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function lexicalOverlapScore(queryTokens: string[], content: string, title: string): number {
  if (queryTokens.length === 0) return 0;
  const hay = `${title} ${content}`.toLowerCase();
  let matched = 0;
  for (const tok of queryTokens) {
    if (hay.includes(tok)) matched += 1;
  }
  return matched / queryTokens.length;
}

/**
 * Deduplicate near-identical overlapping chunks from the same document page/window
 * while preserving top-scoring distinct evidence passages.
 */
function deduplicateResults(results: VectorSearchResult[]): VectorSearchResult[] {
  const kept: VectorSearchResult[] = [];
  for (const cand of results) {
    const tokensA = new Set(tokenizeForLexical(cand.content));
    let isDup = false;
    for (const prev of kept) {
      if (prev.documentId !== cand.documentId) continue;
      const tokensB = new Set(tokenizeForLexical(prev.content));
      if (tokensA.size === 0 || tokensB.size === 0) continue;
      let intersection = 0;
      for (const t of tokensA) {
        if (tokensB.has(t)) intersection++;
      }
      const jaccard = intersection / (tokensA.size + tokensB.size - intersection);
      if (jaccard >= 0.72) {
        isDup = true;
        break;
      }
    }
    if (!isDup) kept.push(cand);
  }
  return kept;
}

/**
 * Persistent local vector store backed by SQLite (cosine similarity + hybrid lexical reranking
 * + deduplication) enforcing strict org_id tenant isolation and document visibility controls.
 */
export class LocalSqliteVectorStore implements VectorStore {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  upsertChunks(records: VectorRecord[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO document_chunks (
        id, document_id, user_id, org_id, workspace_id, visibility,
        chunk_index, page_number, section_title,
        content, token_estimate, embedding_json, embedding_dim, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();

    this.db.exec("BEGIN TRANSACTION");
    try {
      for (const rec of records) {
        stmt.run(
          rec.id || crypto.randomUUID(),
          rec.documentId,
          rec.userId,
          rec.orgId,
          rec.workspaceId ?? null,
          rec.visibility || "workspace",
          rec.chunkIndex,
          rec.pageNumber,
          rec.sectionTitle,
          rec.content,
          rec.tokenEstimate,
          JSON.stringify(rec.embedding),
          rec.embedding.length,
          now
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  deleteByDocument(userId: string, documentId: string, orgId?: string | null): number {
    const res = orgId
      ? this.db
          .prepare("DELETE FROM document_chunks WHERE document_id = ? AND org_id = ?")
          .run(documentId, orgId)
      : this.db
          .prepare("DELETE FROM document_chunks WHERE user_id = ? AND document_id = ?")
          .run(userId, documentId);
    return Number(res.changes || 0);
  }

  search(query: VectorSearchQuery): VectorSearchResult[] {
    const clauses: string[] = ["d.status = 'ready'"];
    const params: any[] = [];

    if (query.orgId) {
      clauses.push("d.org_id = ?");
      params.push(query.orgId);
      clauses.push("(d.visibility = 'workspace' OR d.user_id = ?)");
      params.push(query.userId);
    } else {
      clauses.push("c.user_id = ?");
      params.push(query.userId);
    }

    if (query.documentScopeId) {
      clauses.push("c.document_id = ?");
      params.push(query.documentScopeId);
    }

    if (query.sourceTypeFilter) {
      clauses.push("d.source_type = ?");
      params.push(query.sourceTypeFilter);
    }

    const sql = `
      SELECT c.id, c.document_id, c.chunk_index, c.page_number, c.section_title,
             c.content, c.embedding_json, d.title, d.filename, d.file_type,
             d.source_type, d.source_ref, d.version_number, d.doc_version_label, d.updated_at
      FROM document_chunks c
      INNER JOIN documents d ON d.id = c.document_id
      WHERE ${clauses.join(" AND ")}
    `;

    const rows = this.db.prepare(sql).all(...params) as Array<any>;
    if (rows.length === 0) return [];

    const queryTokens = tokenizeForLexical(query.queryText);
    const scored: VectorSearchResult[] = [];

    for (const row of rows) {
      let embedding: number[];
      try {
        embedding = JSON.parse(row.embedding_json);
      } catch {
        continue;
      }
      const vecSim = Math.max(0, cosineSimilarity(query.queryEmbedding, embedding));
      const lexSim = lexicalOverlapScore(queryTokens, row.content, row.title);
      // Slight boost for exact phrase/section match during reranking
      const sectionBonus =
        row.section_title && queryTokens.some((t) => row.section_title.toLowerCase().includes(t))
          ? 0.04
          : 0;
      const combined = Math.min(1, vecSim * 0.76 + lexSim * 0.24 + sectionBonus);

      scored.push({
        id: row.id,
        documentId: row.document_id,
        documentTitle: row.title,
        filename: row.filename,
        fileType: row.file_type,
        sourceType: row.source_type || "upload",
        sourceRef: row.source_ref || null,
        versionNumber: Number(row.version_number || 1),
        docVersionLabel: row.doc_version_label || null,
        chunkIndex: row.chunk_index,
        pageNumber: row.page_number,
        sectionTitle: row.section_title,
        content: row.content,
        score: Number(combined.toFixed(4)),
        vectorScore: Number(vecSim.toFixed(4)),
        lexicalScore: Number(lexSim.toFixed(4)),
        updatedAt: row.updated_at,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    const minScore = query.minScore ?? 0;
    const filtered = scored.filter((item) => item.score >= minScore);
    const deduped = deduplicateResults(filtered);
    return deduped.slice(0, query.topK);
  }
}
