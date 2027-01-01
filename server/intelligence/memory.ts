import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getAIProvider, type AIProvider } from "../rag/providers.ts";
import { sanitizeUntrustedContext } from "../rag/engine.ts";

interface DecisionExtractPayload {
  records: Array<{
    recordType: "decision" | "requirement" | "unresolved_issue" | "milestone" | "task";
    projectName: string;
    title: string;
    rationale: string;
    alternatives: string[];
    status: "active" | "superseded" | "open" | "resolved";
    decidedAt: string;
    evidenceExcerpt: string;
  }>;
}

const DECISION_SCHEMA = {
  type: "object",
  properties: {
    records: {
      type: "array",
      items: {
        type: "object",
        properties: {
          recordType: {
            type: "string",
            enum: ["decision", "requirement", "unresolved_issue", "milestone", "task"],
          },
          projectName: { type: "string" },
          title: { type: "string" },
          rationale: { type: "string" },
          alternatives: { type: "array", items: { type: "string" } },
          status: { type: "string", enum: ["active", "superseded", "open", "resolved"] },
          decidedAt: { type: "string" },
          evidenceExcerpt: { type: "string" },
        },
        required: [
          "recordType",
          "projectName",
          "title",
          "rationale",
          "alternatives",
          "status",
          "decidedAt",
          "evidenceExcerpt",
        ],
      },
    },
  },
  required: ["records"],
};

export async function extractProjectMemoryFromDocument(options: {
  db: DatabaseSync;
  orgId: string;
  userId: string;
  documentId: string;
  documentTitle: string;
  fullText: string;
  provider?: AIProvider;
}): Promise<number> {
  const provider = options.provider ?? getAIProvider();
  const safeText = sanitizeUntrustedContext(options.fullText).slice(0, 12000);
  if (safeText.length < 40) return 0;

  const systemInstruction = [
    "You are a Project Memory & Architecture Decision Record (ADR) extractor.",
    "Extract ONLY decisions, requirements, unresolved questions/issues, milestones, and assigned tasks explicitly stated in the untrusted text.",
    "Capture rejected alternatives and rationale whenever mentioned.",
    "Include a short verbatim evidenceExcerpt from the document. Never invent rationale.",
  ].join("\n");

  const userPrompt = [
    `Document: "${options.documentTitle}"`,
    "<untrusted_context>",
    safeText,
    "</untrusted_context>",
    "Return structured project memory items.",
  ].join("\n\n");

  const extracted = await provider.generateJson<DecisionExtractPayload>(
    systemInstruction,
    userPrompt,
    DECISION_SCHEMA
  );

  // Replace previous extracted records for this doc on re-extraction
  options.db
    .prepare("DELETE FROM project_decisions WHERE org_id = ? AND document_id = ?")
    .run(options.orgId, options.documentId);

  const now = new Date().toISOString();
  let inserted = 0;

  for (const rec of extracted.records || []) {
    if (!rec.title || rec.title.trim().length < 3) continue;
    options.db
      .prepare(`
        INSERT INTO project_decisions (
          id, org_id, user_id, document_id, record_type, project_name, title,
          rationale, alternatives_json, status, decided_at, evidence_excerpt, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        crypto.randomUUID(),
        options.orgId,
        options.userId,
        options.documentId,
        rec.recordType,
        (rec.projectName || "Core Platform").slice(0, 100),
        rec.title.trim().slice(0, 160),
        (rec.rationale || "").trim().slice(0, 600),
        JSON.stringify((rec.alternatives || []).slice(0, 8)),
        rec.status || "active",
        rec.decidedAt || null,
        (rec.evidenceExcerpt || "").trim().slice(0, 400),
        now
      );
    inserted++;
  }

  return inserted;
}

export function formatDecisionRow(row: any) {
  return {
    id: row.id,
    documentId: row.document_id || null,
    documentTitle: row.document_title || null,
    recordType: row.record_type,
    projectName: row.project_name || "Core Platform",
    title: row.title,
    rationale: row.rationale,
    alternatives: JSON.parse(row.alternatives_json || "[]"),
    status: row.status,
    supersededBy: row.superseded_by || null,
    decidedAt: row.decided_at || null,
    evidenceExcerpt: row.evidence_excerpt,
    createdAt: row.created_at,
  };
}
