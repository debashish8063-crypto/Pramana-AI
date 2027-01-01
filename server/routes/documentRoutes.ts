import crypto from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAuth, requireRole, type AuthenticatedRequest } from "../auth.ts";
import { config } from "../config.ts";
import { getDb, logActivity } from "../db.ts";
import { chunkPages } from "../documents/chunker.ts";
import {
  extractDocumentText,
  sanitizeFilename,
  validateUploadedFile,
} from "../documents/extractor.ts";
import { deleteDocumentGraph, extractAndPersistGraphForDocument } from "../intelligence/graph.ts";
import { extractProjectMemoryFromDocument } from "../intelligence/memory.ts";
import { getAIProvider } from "../rag/providers.ts";
import { SAMPLE_ENTERPRISE_DOCS } from "../rag/sampleDocs.ts";
import { LocalSqliteVectorStore } from "../rag/vectorStore.ts";
import { createRateLimiter } from "../rateLimit.ts";

const router = Router();
router.use(requireAuth);

const uploadLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: "Upload rate limit reached. Please wait briefly before uploading more files.",
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxFileSizeBytes,
    files: 1,
  },
});

const visibilitySchema = z.object({
  visibility: z.enum(["workspace", "private"]),
});

export function formatDocumentRow(row: any) {
  return {
    id: row.id,
    userId: row.user_id,
    orgId: row.org_id,
    workspaceId: row.workspace_id || null,
    visibility: row.visibility || "workspace",
    sourceType: row.source_type || "upload",
    sourceRef: row.source_ref || null,
    versionNumber: Number(row.version_number || 1),
    docVersionLabel: row.doc_version_label || `v${row.version_number || 1}`,
    title: row.title,
    filename: row.filename,
    fileType: row.file_type,
    fileSize: row.file_size,
    mimeType: row.mime_type,
    sha256: row.sha256,
    status: row.status,
    errorMessage: row.error_message || null,
    pageCount: row.page_count,
    charCount: row.char_count,
    chunkCount: row.chunk_count,
    embeddingModel: row.embedding_model,
    isSample: Boolean(row.is_sample),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ingestDocumentBuffer(options: {
  userId: string;
  orgId: string;
  workspaceId?: string | null;
  visibility?: "workspace" | "private";
  sourceType?: "upload" | "sample";
  sourceRef?: string | null;
  docVersionLabel?: string | null;
  filename: string;
  title?: string;
  mimeType: string;
  buffer: Buffer;
  isSample?: boolean;
}) {
  const db = getDb();
  const provider = getAIProvider();
  const vectorStore = new LocalSqliteVectorStore(db);

  const safeFilename = sanitizeFilename(options.filename);
  const fileType = validateUploadedFile(safeFilename, options.mimeType, options.buffer);
  const sha256 = crypto.createHash("sha256").update(options.buffer).digest("hex");
  const docId = crypto.randomUUID();
  const now = new Date().toISOString();
  const visibility = options.visibility || "workspace";
  const sourceType = options.sourceType || (options.isSample ? "sample" : "upload");
  const docVersionLabel = (options.docVersionLabel || "v1.0").trim().slice(0, 32);
  const derivedTitle =
    (options.title || safeFilename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ")).trim().slice(0, 140) ||
    safeFilename;

  db.prepare(`
    INSERT INTO documents (
      id, user_id, org_id, workspace_id, visibility, source_type, source_ref,
      version_number, doc_version_label, title, filename, file_type, file_size,
      mime_type, sha256, status, error_message, page_count, char_count, chunk_count,
      embedding_model, is_sample, raw_text, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'processing', NULL, 0, 0, 0, ?, ?, NULL, ?, ?)
  `).run(
    docId,
    options.userId,
    options.orgId,
    options.workspaceId ?? null,
    visibility,
    sourceType,
    options.sourceRef ?? null,
    docVersionLabel,
    derivedTitle,
    safeFilename,
    fileType,
    options.buffer.length,
    options.mimeType || "application/octet-stream",
    sha256,
    provider.embeddingModel,
    options.isSample ? 1 : 0,
    now,
    now
  );

  try {
    const extracted = await extractDocumentText(options.buffer, fileType);
    const chunks = chunkPages(extracted.pages);
    if (chunks.length === 0) {
      throw new Error("Document extraction succeeded but produced zero indexable chunks.");
    }

    const embeddings = await provider.embedTexts(chunks.map((c) => c.content));

    vectorStore.upsertChunks(
      chunks.map((chunk, idx) => ({
        id: crypto.randomUUID(),
        documentId: docId,
        userId: options.userId,
        orgId: options.orgId,
        workspaceId: options.workspaceId ?? null,
        visibility,
        chunkIndex: chunk.chunkIndex,
        pageNumber: chunk.pageNumber,
        sectionTitle: chunk.sectionTitle,
        content: chunk.content,
        tokenEstimate: chunk.tokenEstimate,
        embedding: embeddings[idx],
      }))
    );

    const doneAt = new Date().toISOString();
    db.prepare(`
      UPDATE documents
      SET status = 'ready', page_count = ?, char_count = ?, chunk_count = ?, raw_text = ?, updated_at = ?
      WHERE id = ? AND org_id = ?
    `).run(extracted.pageCount, extracted.fullText.length, chunks.length, extracted.fullText, doneAt, docId, options.orgId);

    db.prepare(`
      INSERT INTO document_versions (
        id, document_id, org_id, user_id, version_number, version_label, sha256,
        file_size, char_count, chunk_count, change_note, raw_text, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      docId,
      options.orgId,
      options.userId,
      docVersionLabel,
      sha256,
      options.buffer.length,
      extracted.fullText.length,
      chunks.length,
      sourceType === "sample" ? "Sample corpus ingestion" : "Initial upload",
      extracted.fullText,
      doneAt
    );

    logActivity(
      db,
      options.userId,
      "document_indexed",
      "document",
      docId,
      `Indexed "${derivedTitle}" (${docVersionLabel}, ${chunks.length} chunks, ${extracted.pageCount} pages)`,
      options.orgId
    );

    const saved = db
      .prepare("SELECT * FROM documents WHERE id = ? AND org_id = ?")
      .get(docId, options.orgId);
    return formatDocumentRow(saved);
  } catch (err: any) {
    const failAt = new Date().toISOString();
    const message = err?.message || "Document processing failed.";
    db.prepare(`
      UPDATE documents
      SET status = 'failed', error_message = ?, updated_at = ?
      WHERE id = ? AND org_id = ?
    `).run(message.slice(0, 400), failAt, docId, options.orgId);

    logActivity(
      db,
      options.userId,
      "document_failed",
      "document",
      docId,
      `Failed indexing "${derivedTitle}": ${message.slice(0, 120)}`,
      options.orgId
    );
    throw err;
  }
}

export async function updateDocumentVersion(options: {
  documentId: string;
  userId: string;
  orgId: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  versionLabel?: string;
  changeNote?: string;
}) {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM documents WHERE id = ? AND org_id = ?")
    .get(options.documentId, options.orgId) as any;

  if (!existing) {
    throw new Error("Document not found.");
  }

  const provider = getAIProvider();
  const vectorStore = new LocalSqliteVectorStore(db);

  const safeFilename = sanitizeFilename(options.filename);
  const fileType = validateUploadedFile(safeFilename, options.mimeType, options.buffer);
  const sha256 = crypto.createHash("sha256").update(options.buffer).digest("hex");

  const extracted = await extractDocumentText(options.buffer, fileType);
  const chunks = chunkPages(extracted.pages);
  if (chunks.length === 0) {
    throw new Error("Updated document produced zero indexable chunks.");
  }

  const embeddings = await provider.embedTexts(chunks.map((c) => c.content));

  const previousVersion = Number(existing.version_number || 1);
  const nextVersion = previousVersion + 1;
  const nextLabel = (options.versionLabel || `v${nextVersion}.0`).trim().slice(0, 32);
  const previousText = String(existing.raw_text || "");
  const now = new Date().toISOString();

  // Replace chunks atomically
  vectorStore.deleteByDocument(options.userId, existing.id, options.orgId);
  vectorStore.upsertChunks(
    chunks.map((chunk, idx) => ({
      id: crypto.randomUUID(),
      documentId: existing.id,
      userId: existing.user_id,
      orgId: options.orgId,
      workspaceId: existing.workspace_id ?? null,
      visibility: (existing.visibility as "workspace" | "private") || "workspace",
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber,
      sectionTitle: chunk.sectionTitle,
      content: chunk.content,
      tokenEstimate: chunk.tokenEstimate,
      embedding: embeddings[idx],
    }))
  );

  db.prepare(`
    UPDATE documents
    SET filename = ?, file_type = ?, file_size = ?, mime_type = ?, sha256 = ?,
        version_number = ?, doc_version_label = ?, status = 'ready', error_message = NULL,
        page_count = ?, char_count = ?, chunk_count = ?, embedding_model = ?, raw_text = ?, updated_at = ?
    WHERE id = ? AND org_id = ?
  `).run(
    safeFilename,
    fileType,
    options.buffer.length,
    options.mimeType || existing.mime_type,
    sha256,
    nextVersion,
    nextLabel,
    extracted.pageCount,
    extracted.fullText.length,
    chunks.length,
    provider.embeddingModel,
    extracted.fullText,
    now,
    existing.id,
    options.orgId
  );

  db.prepare(`
    INSERT INTO document_versions (
      id, document_id, org_id, user_id, version_number, version_label, sha256,
      file_size, char_count, chunk_count, change_note, raw_text, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    existing.id,
    options.orgId,
    options.userId,
    nextVersion,
    nextLabel,
    sha256,
    options.buffer.length,
    extracted.fullText.length,
    chunks.length,
    (options.changeNote || `Updated to ${nextLabel}`).slice(0, 300),
    extracted.fullText,
    now
  );

  void previousText;
  logActivity(
    db,
    options.userId,
    "document_version_updated",
    "document",
    existing.id,
    `Updated "${existing.title}" from v${previousVersion} to v${nextVersion} (${nextLabel})`,
    options.orgId
  );

  const saved = db
    .prepare("SELECT * FROM documents WHERE id = ? AND org_id = ?")
    .get(existing.id, options.orgId);

  return { document: formatDocumentRow(saved) };
}

router.get("/", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const search = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "";
  const sourceFilter = typeof req.query.sourceType === "string" ? req.query.sourceType.trim().toLowerCase() : "";

  const rows = db
    .prepare(
      `SELECT * FROM documents
       WHERE org_id = ? AND (visibility = 'workspace' OR user_id = ?)
       ORDER BY updated_at DESC`
    )
    .all(req.user!.orgId, req.user!.id) as Array<any>;

  const documents = rows
    .map(formatDocumentRow)
    .filter((doc) => {
      if (statusFilter && statusFilter !== "all" && doc.status !== statusFilter) return false;
      if (sourceFilter && sourceFilter !== "all" && doc.sourceType !== sourceFilter) return false;
      if (!search) return true;
      return (
        doc.title.toLowerCase().includes(search) ||
        doc.filename.toLowerCase().includes(search) ||
        doc.fileType.toLowerCase().includes(search) ||
        (doc.docVersionLabel || "").toLowerCase().includes(search)
      );
    });

  res.json({ documents });
});

router.post("/upload", requireRole("editor"), uploadLimiter, (req: AuthenticatedRequest, res) => {
  upload.single("file")(req, res, async (multerErr: any) => {
    if (multerErr) {
      if (multerErr.code === "LIMIT_FILE_SIZE") {
        const mb = Math.round(config.maxFileSizeBytes / (1024 * 1024));
        res.status(400).json({ error: `File exceeds maximum allowed size of ${mb} MB.` });
        return;
      }
      res.status(400).json({ error: multerErr.message || "File upload failed." });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Select a PDF, DOCX, TXT, or MD file to upload." });
      return;
    }

    try {
      const customTitle = typeof req.body?.title === "string" ? req.body.title.trim() : undefined;
      const visibility = req.body?.visibility === "private" ? "private" : "workspace";
      const docVersionLabel =
        typeof req.body?.versionLabel === "string" && req.body.versionLabel.trim()
          ? req.body.versionLabel.trim()
          : "v1.0";

      const doc = await ingestDocumentBuffer({
        userId: req.user!.id,
        orgId: req.user!.orgId,
        workspaceId: req.user!.workspaceId,
        visibility,
        sourceType: "upload",
        docVersionLabel,
        filename: file.originalname,
        title: customTitle || undefined,
        mimeType: file.mimetype,
        buffer: file.buffer,
      });
      res.status(201).json({ document: doc });
    } catch (err: any) {
      const msg = err?.message || "Failed to process uploaded document.";
      const isClientError =
        msg.includes("Unsupported") ||
        msg.includes("Invalid") ||
        msg.includes("empty") ||
        msg.includes("exceeds") ||
        msg.includes("Binary") ||
        msg.includes("No readable") ||
        msg.includes("No extractable");
      res.status(isClientError ? 400 : 500).json({ error: msg });
    }
  });
});

router.post("/sample", requireRole("editor"), uploadLimiter, async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const existingTitles = new Set(
    (
      db
        .prepare("SELECT title FROM documents WHERE org_id = ?")
        .all(req.user!.orgId) as Array<{ title: string }>
    ).map((r) => r.title)
  );

  const created: any[] = [];
  const skipped: string[] = [];

  try {
    for (const seed of SAMPLE_ENTERPRISE_DOCS) {
      if (existingTitles.has(seed.title)) {
        skipped.push(seed.title);
        continue;
      }
      const doc = await ingestDocumentBuffer({
        userId: req.user!.id,
        orgId: req.user!.orgId,
        workspaceId: req.user!.workspaceId,
        visibility: "workspace",
        sourceType: "sample",
        docVersionLabel: seed.docVersionLabel,
        filename: seed.filename,
        title: seed.title,
        mimeType: "text/markdown",
        buffer: Buffer.from(seed.content, "utf8"),
        isSample: true,
      });
      created.push(doc);
    }

    res.status(created.length > 0 ? 201 : 200).json({
      documents: created,
      skipped,
      message:
        created.length > 0
          ? `Indexed ${created.length} sample engineering documents.`
          : "Sample engineering documents are already indexed.",
    });
  } catch (err: any) {
    res.status(500).json({
      error: err?.message || "Failed to index sample engineering documents.",
    });
  }
});

router.get("/:id", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT * FROM documents WHERE id = ? AND org_id = ? AND (visibility = 'workspace' OR user_id = ?)"
    )
    .get(String(req.params.id), req.user!.orgId, req.user!.id);

  if (!row) {
    res.status(404).json({ error: "Document not found." });
    return;
  }
  res.json({ document: formatDocumentRow(row) });
});

router.get("/:id/versions", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docId = String(req.params.id);
  const owned = db
    .prepare(
      "SELECT id FROM documents WHERE id = ? AND org_id = ? AND (visibility = 'workspace' OR user_id = ?)"
    )
    .get(docId, req.user!.orgId, req.user!.id);

  if (!owned) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  const rows = db
    .prepare(
      `SELECT id, version_number, version_label, sha256, file_size, char_count, chunk_count, change_note, created_at
       FROM document_versions
       WHERE document_id = ? AND org_id = ?
       ORDER BY version_number DESC`
    )
    .all(docId, req.user!.orgId) as Array<any>;

  res.json({
    versions: rows.map((v) => ({
      id: v.id,
      versionNumber: v.version_number,
      versionLabel: v.version_label || `v${v.version_number}`,
      sha256: v.sha256,
      fileSize: v.file_size,
      charCount: v.char_count,
      chunkCount: v.chunk_count,
      changeNote: v.change_note || "",
      createdAt: v.created_at,
    })),
  });
});

router.post("/:id/version", requireRole("editor"), uploadLimiter, (req: AuthenticatedRequest, res) => {
  upload.single("file")(req, res, async (multerErr: any) => {
    if (multerErr) {
      res.status(400).json({ error: multerErr.message || "Version upload failed." });
      return;
    }

    const docId = String(req.params.id);
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Select a PDF, DOCX, TXT, or MD file for the new version." });
      return;
    }

    try {
      const versionLabel =
        typeof req.body?.versionLabel === "string" ? req.body.versionLabel.trim() : undefined;
      const changeNote =
        typeof req.body?.changeNote === "string" ? req.body.changeNote.trim() : undefined;

      const result = await updateDocumentVersion({
        documentId: docId,
        userId: req.user!.id,
        orgId: req.user!.orgId,
        filename: file.originalname,
        mimeType: file.mimetype,
        buffer: file.buffer,
        versionLabel,
        changeNote,
      });
      res.json(result);
    } catch (err: any) {
      const msg = err?.message || "Failed to update document version.";
      res.status(msg === "Document not found." ? 404 : 400).json({ error: msg });
    }
  });
});

router.post("/:id/reindex", requireRole("editor"), uploadLimiter, async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docId = String(req.params.id);
  const existing = db
    .prepare("SELECT * FROM documents WHERE id = ? AND org_id = ?")
    .get(docId, req.user!.orgId) as any;

  if (!existing) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  const rawText = String(existing.raw_text || "").trim();
  if (!rawText) {
    res.status(400).json({ error: "No stored source text available to reindex. Upload a new version instead." });
    return;
  }

  try {
    const provider = getAIProvider();
    const vectorStore = new LocalSqliteVectorStore(db);
    const chunks = chunkPages([{ pageNumber: 1, text: rawText }]);
    if (chunks.length === 0) {
      res.status(400).json({ error: "Document produced zero indexable chunks." });
      return;
    }

    const embeddings = await provider.embedTexts(chunks.map((c) => c.content));
    vectorStore.deleteByDocument(req.user!.id, docId, req.user!.orgId);
    vectorStore.upsertChunks(
      chunks.map((chunk, idx) => ({
        id: crypto.randomUUID(),
        documentId: docId,
        userId: existing.user_id,
        orgId: req.user!.orgId,
        workspaceId: existing.workspace_id ?? null,
        visibility: (existing.visibility as "workspace" | "private") || "workspace",
        chunkIndex: chunk.chunkIndex,
        pageNumber: chunk.pageNumber,
        sectionTitle: chunk.sectionTitle,
        content: chunk.content,
        tokenEstimate: chunk.tokenEstimate,
        embedding: embeddings[idx],
      }))
    );

    const now = new Date().toISOString();
    db.prepare(
      "UPDATE documents SET status = 'ready', chunk_count = ?, embedding_model = ?, error_message = NULL, updated_at = ? WHERE id = ? AND org_id = ?"
    ).run(chunks.length, provider.embeddingModel, now, docId, req.user!.orgId);

    logActivity(
      db,
      req.user!.id,
      "document_reindexed",
      "document",
      docId,
      `Reindexed "${existing.title}" (${chunks.length} chunks)`,
      req.user!.orgId
    );

    const updated = db.prepare("SELECT * FROM documents WHERE id = ?").get(docId);
    res.json({ document: formatDocumentRow(updated) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to reindex document." });
  }
});

router.post("/:id/analyze", requireRole("editor"), async (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docId = String(req.params.id);
  const existing = db
    .prepare("SELECT * FROM documents WHERE id = ? AND org_id = ?")
    .get(docId, req.user!.orgId) as any;

  if (!existing || !existing.raw_text) {
    res.status(404).json({ error: "Document or extracted text not found." });
    return;
  }

  try {
    const graphResult = await extractAndPersistGraphForDocument({
      db,
      orgId: req.user!.orgId,
      userId: req.user!.id,
      documentId: docId,
      documentTitle: existing.title,
      fullText: existing.raw_text,
    });
    const memoryCount = await extractProjectMemoryFromDocument({
      db,
      orgId: req.user!.orgId,
      userId: req.user!.id,
      documentId: docId,
      documentTitle: existing.title,
      fullText: existing.raw_text,
    });

    logActivity(
      db,
      req.user!.id,
      "document_analyzed",
      "document",
      docId,
      `Extracted ${graphResult.entitiesCount} entities, ${graphResult.relationshipsCount} relationships, and ${memoryCount} memory records from "${existing.title}"`,
      req.user!.orgId
    );

    res.json({ ok: true, graph: graphResult, memoryRecords: memoryCount });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Intelligence extraction failed." });
  }
});

router.patch("/:id/visibility", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const parsed = visibilitySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Visibility must be 'workspace' or 'private'." });
    return;
  }

  const db = getDb();
  const docId = String(req.params.id);
  const existing = db
    .prepare("SELECT id, title, user_id FROM documents WHERE id = ? AND org_id = ?")
    .get(docId, req.user!.orgId) as any;

  if (!existing) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  if (existing.user_id !== req.user!.id && req.user!.role !== "owner" && req.user!.role !== "admin") {
    res.status(403).json({ error: "Only the document owner or an admin can change visibility." });
    return;
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE documents SET visibility = ?, updated_at = ? WHERE id = ? AND org_id = ?").run(
    parsed.data.visibility,
    now,
    docId,
    req.user!.orgId
  );
  db.prepare("UPDATE document_chunks SET visibility = ? WHERE document_id = ? AND org_id = ?").run(
    parsed.data.visibility,
    docId,
    req.user!.orgId
  );

  logActivity(
    db,
    req.user!.id,
    "document_visibility_changed",
    "document",
    docId,
    `Changed "${existing.title}" visibility to ${parsed.data.visibility}`,
    req.user!.orgId
  );

  const updated = db.prepare("SELECT * FROM documents WHERE id = ?").get(docId);
  res.json({ document: formatDocumentRow(updated) });
});

router.get("/:id/chunks", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docId = String(req.params.id);
  const owned = db
    .prepare(
      `SELECT id, title, file_type, page_count, doc_version_label, version_number
       FROM documents
       WHERE id = ? AND org_id = ? AND (visibility = 'workspace' OR user_id = ?)`
    )
    .get(docId, req.user!.orgId, req.user!.id) as any;

  if (!owned) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  const rows = db
    .prepare(
      `SELECT id, chunk_index, page_number, section_title, content, token_estimate, embedding_dim, created_at
       FROM document_chunks
       WHERE document_id = ? AND org_id = ?
       ORDER BY chunk_index ASC`
    )
    .all(docId, req.user!.orgId) as Array<any>;

  res.json({
    document: {
      id: owned.id,
      title: owned.title,
      fileType: owned.file_type,
      pageCount: owned.page_count,
      docVersionLabel: owned.doc_version_label || `v${owned.version_number || 1}`,
    },
    chunks: rows.map((r) => ({
      id: r.id,
      chunkIndex: r.chunk_index,
      pageNumber: r.page_number,
      sectionTitle: r.section_title,
      content: r.content,
      tokenEstimate: r.token_estimate,
      embeddingDim: r.embedding_dim,
      createdAt: r.created_at,
    })),
  });
});

router.delete("/:id", requireRole("editor"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const docId = String(req.params.id);
  const existing = db
    .prepare("SELECT id, title, user_id FROM documents WHERE id = ? AND org_id = ?")
    .get(docId, req.user!.orgId) as { id: string; title: string; user_id: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  if (existing.user_id !== req.user!.id && req.user!.role !== "owner" && req.user!.role !== "admin") {
    res.status(403).json({ error: "Only the document owner or an admin can delete this document." });
    return;
  }

  const vectorStore = new LocalSqliteVectorStore(db);
  const deletedVectors = vectorStore.deleteByDocument(req.user!.id, docId, req.user!.orgId);
  const deletedEdges = deleteDocumentGraph(db, req.user!.orgId, docId);
  db.prepare("DELETE FROM project_decisions WHERE org_id = ? AND document_id = ?").run(
    req.user!.orgId,
    docId
  );
  db.prepare("DELETE FROM documents WHERE id = ? AND org_id = ?").run(docId, req.user!.orgId);

  logActivity(
    db,
    req.user!.id,
    "document_deleted",
    "document",
    docId,
    `Deleted "${existing.title}" (${deletedVectors} vectors, ${deletedEdges} graph edges cleaned)`,
    req.user!.orgId
  );

  res.json({ ok: true, deletedDocumentId: docId, deletedVectors, deletedEdges });
});

export default router;
