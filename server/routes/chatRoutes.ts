import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthenticatedRequest } from "../auth.ts";
import { getDb, logActivity } from "../db.ts";
import { runRagPipeline } from "../rag/engine.ts";
import { createRateLimiter } from "../rateLimit.ts";

const router = Router();
router.use(requireAuth);

const chatLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  message: "Query rate limit reached. Please pause briefly before asking another question.",
});

const createSessionSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  documentScopeId: z.string().uuid().nullable().optional(),
});

const renameSessionSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  documentScopeId: z.string().uuid().nullable().optional(),
});

const askSchema = z.object({
  sessionId: z.string().uuid().optional(),
  question: z.string().trim().min(2, "Enter a question of at least 2 characters.").max(2000),
  documentScopeId: z.string().uuid().nullable().optional(),
  topK: z.number().int().min(1).max(12).optional(),
  stream: z.boolean().optional(),
});

function formatSession(row: any) {
  return {
    id: row.id,
    title: row.title,
    documentScopeId: row.document_scope_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: Number(row.message_count || 0),
  };
}

function formatMessage(row: any) {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    citations: JSON.parse(row.citations_json || "[]"),
    relatedEntities: JSON.parse(row.related_entities_json || "[]"),
    conflicts: JSON.parse(row.conflicts_json || "[]"),
    uncertaintyWarning: row.uncertainty_warning || null,
    retrievalMs: row.retrieval_ms,
    generationMs: row.generation_ms,
    totalMs: row.total_ms,
    grounded: Boolean(row.grounded),
    model: row.model,
    createdAt: row.created_at,
  };
}

function canAccessDocument(db: any, docId: string, orgId: string, userId: string): boolean {
  const row = db
    .prepare(
      "SELECT id FROM documents WHERE id = ? AND org_id = ? AND (visibility = 'workspace' OR user_id = ?)"
    )
    .get(docId, orgId, userId);
  return Boolean(row);
}

router.get("/sessions", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT s.*, COUNT(m.id) AS message_count
      FROM chat_sessions s
      LEFT JOIN chat_messages m ON m.session_id = s.id AND m.user_id = s.user_id
      WHERE s.user_id = ? AND (s.org_id = ? OR s.org_id IS NULL)
      GROUP BY s.id
      ORDER BY s.updated_at DESC
    `)
    .all(req.user!.id, req.user!.orgId) as Array<any>;

  res.json({ sessions: rows.map(formatSession) });
});

router.post("/sessions", (req: AuthenticatedRequest, res) => {
  const parsed = createSessionSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid session data." });
    return;
  }

  const db = getDb();
  if (parsed.data.documentScopeId) {
    if (!canAccessDocument(db, parsed.data.documentScopeId, req.user!.orgId, req.user!.id)) {
      res.status(404).json({ error: "Selected document scope was not found." });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = parsed.data.title || "New investigation";

  db.prepare(`
    INSERT INTO chat_sessions (id, user_id, org_id, title, document_scope_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, req.user!.orgId, title, parsed.data.documentScopeId ?? null, now, now);

  res.status(201).json({
    session: {
      id,
      title,
      documentScopeId: parsed.data.documentScopeId ?? null,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    },
  });
});

router.patch("/sessions/:id", (req: AuthenticatedRequest, res) => {
  const parsed = renameSessionSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid update payload." });
    return;
  }

  const db = getDb();
  const sessionId = String(req.params.id);
  const existing = db
    .prepare("SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?")
    .get(sessionId, req.user!.id) as any;
  if (!existing) {
    res.status(404).json({ error: "Investigation not found." });
    return;
  }

  let nextScope = existing.document_scope_id;
  if (parsed.data.documentScopeId !== undefined) {
    if (parsed.data.documentScopeId === null) {
      nextScope = null;
    } else {
      if (!canAccessDocument(db, parsed.data.documentScopeId, req.user!.orgId, req.user!.id)) {
        res.status(404).json({ error: "Selected document scope was not found." });
        return;
      }
      nextScope = parsed.data.documentScopeId;
    }
  }

  const nextTitle = parsed.data.title ?? existing.title;
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE chat_sessions SET title = ?, document_scope_id = ?, updated_at = ? WHERE id = ? AND user_id = ?"
  ).run(nextTitle, nextScope, now, sessionId, req.user!.id);

  res.json({
    session: {
      id: sessionId,
      title: nextTitle,
      documentScopeId: nextScope,
      createdAt: existing.created_at,
      updatedAt: now,
    },
  });
});

router.delete("/sessions/:id", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const sessionId = String(req.params.id);
  const del = db
    .prepare("DELETE FROM chat_sessions WHERE id = ? AND user_id = ?")
    .run(sessionId, req.user!.id);

  if (!del.changes) {
    res.status(404).json({ error: "Investigation not found." });
    return;
  }
  res.json({ ok: true });
});

router.get("/sessions/:id/messages", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const sessionId = String(req.params.id);
  const owned = db
    .prepare("SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?")
    .get(sessionId, req.user!.id);
  if (!owned) {
    res.status(404).json({ error: "Investigation not found." });
    return;
  }

  const rows = db
    .prepare(
      "SELECT * FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC"
    )
    .all(sessionId, req.user!.id) as Array<any>;

  res.json({ messages: rows.map(formatMessage) });
});

router.post("/sessions/:id/clear", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const sessionId = String(req.params.id);
  const owned = db
    .prepare("SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?")
    .get(sessionId, req.user!.id);
  if (!owned) {
    res.status(404).json({ error: "Investigation not found." });
    return;
  }

  db.prepare("DELETE FROM chat_messages WHERE session_id = ? AND user_id = ?").run(
    sessionId,
    req.user!.id
  );
  db.prepare("UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
    "New investigation",
    new Date().toISOString(),
    sessionId,
    req.user!.id
  );
  logActivity(db, req.user!.id, "chat_cleared", "chat_session", sessionId, "Cleared investigation messages", req.user!.orgId);

  res.json({ ok: true });
});

router.post("/ask", chatLimiter, async (req: AuthenticatedRequest, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid question payload." });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;
  const orgId = req.user!.orgId;
  const { question, topK } = parsed.data;
  const shouldStream = Boolean(parsed.data.stream);
  let sessionId = parsed.data.sessionId;
  let documentScopeId = parsed.data.documentScopeId ?? null;

  if (documentScopeId && !canAccessDocument(db, documentScopeId, orgId, userId)) {
    res.status(404).json({ error: "Document scope not found." });
    return;
  }

  const now = new Date().toISOString();
  if (sessionId) {
    const existing = db
      .prepare("SELECT id, title, document_scope_id FROM chat_sessions WHERE id = ? AND user_id = ?")
      .get(sessionId, userId) as any;
    if (!existing) {
      res.status(404).json({ error: "Investigation not found." });
      return;
    }
    if (parsed.data.documentScopeId === undefined) {
      documentScopeId = existing.document_scope_id || null;
    }
    if (existing.title === "New investigation" || existing.title === "New conversation") {
      const autoTitle = question.length > 56 ? `${question.slice(0, 56).trim()}…` : question;
      db.prepare("UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
        autoTitle,
        now,
        sessionId,
        userId
      );
    }
  } else {
    sessionId = crypto.randomUUID();
    const autoTitle = question.length > 56 ? `${question.slice(0, 56).trim()}…` : question;
    db.prepare(`
      INSERT INTO chat_sessions (id, user_id, org_id, title, document_scope_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(sessionId, userId, orgId, autoTitle, documentScopeId, now, now);
  }

  const priorRows = db
    .prepare(
      "SELECT role, content FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 6"
    )
    .all(sessionId, userId) as Array<{ role: "user" | "assistant"; content: string }>;
  const history = priorRows.reverse();

  db.prepare(`
    INSERT INTO chat_messages (
      id, session_id, user_id, org_id, role, content, citations_json,
      related_entities_json, conflicts_json, uncertainty_warning,
      retrieval_ms, generation_ms, total_ms, grounded, model, created_at
    ) VALUES (?, ?, ?, ?, 'user', ?, '[]', '[]', '[]', NULL, 0, 0, 0, 1, NULL, ?)
  `).run(crypto.randomUUID(), sessionId, userId, orgId, question, now);

  if (!shouldStream) {
    try {
      const result = await runRagPipeline({
        db,
        userId,
        orgId,
        question,
        sessionId,
        documentScopeId,
        topK,
        history,
      });
      res.json({ sessionId, ...result });
    } catch (err: any) {
      res.status(502).json({
        error: err?.message || "Failed to generate a grounded response.",
      });
    }
    return;
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const writeEvent = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  writeEvent("session", { sessionId });

  try {
    const result = await runRagPipeline({
      db,
      userId,
      orgId,
      question,
      sessionId,
      documentScopeId,
      topK,
      history,
      signal: abortController.signal,
      onDelta: (delta) => writeEvent("delta", { text: delta }),
    });
    writeEvent("done", { sessionId, ...result });
    res.end();
  } catch (err: any) {
    writeEvent("error", {
      error: err?.message || "Failed to stream response from the knowledge engine.",
    });
    res.end();
  }
});

export default router;
