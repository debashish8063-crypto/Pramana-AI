import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { runRagPipeline } from "../rag/engine.ts";
import type { AIProvider } from "../rag/providers.ts";

export interface WorkflowTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  defaultPrompt: string;
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "tech_doc",
    name: "Technical Documentation",
    category: "Documentation",
    description: "Generate structured engineering documentation with endpoints, components, and constraints.",
    defaultPrompt: "Generate concise technical documentation covering system purpose, key components, APIs, security controls, and operational requirements.",
  },
  {
    id: "project_handover",
    name: "Project Handover Report",
    category: "Operations",
    description: "Compile onboarding context, key decisions, dependencies, and open risks for a new owner.",
    defaultPrompt: "Create a project handover report summarizing architecture, active technical decisions, external dependencies, SLA targets, and unresolved items.",
  },
  {
    id: "meeting_actions",
    name: "Meeting Notes to Action Items",
    category: "Productivity",
    description: "Extract concrete action items, owners, deadlines, and open questions from notes or docs.",
    defaultPrompt: "Extract structured action items, owners, timelines, decisions made, and unresolved questions from the provided context.",
  },
  {
    id: "incident_report",
    name: "Post-Incident Report",
    category: "Reliability",
    description: "Draft a blameless post-incident summary separating confirmed evidence from hypotheses.",
    defaultPrompt: "Draft a blameless post-incident report with Summary, Affected Services, Confirmed Timeline, Evidence-Based Findings, Unconfirmed Hypotheses, and Follow-Up Actions.",
  },
  {
    id: "implementation_checklist",
    name: "Implementation Checklist",
    category: "Engineering",
    description: "Produce a step-by-step delivery checklist covering backend, security, testing, and rollout.",
    defaultPrompt: "Generate a step-by-step implementation checklist grounded in the documented requirements, security standards, and deployment policies.",
  },
  {
    id: "spec_summary",
    name: "Technical Spec Summary",
    category: "Architecture",
    description: "Distill long specifications into crisp goals, non-goals, contracts, and tradeoffs.",
    defaultPrompt: "Summarize the technical specification into Objectives, Key Contracts, Architecture Constraints, Tradeoffs, and Dependencies.",
  },
  {
    id: "unresolved_issues",
    name: "Unresolved Issues Scan",
    category: "Governance",
    description: "Surface open questions, conflicting requirements, and pending technical decisions.",
    defaultPrompt: "Identify all unresolved questions, pending decisions, technical risks, and conflicting requirements documented across the sources.",
  },
  {
    id: "status_summary",
    name: "Project Status Summary",
    category: "Management",
    description: "Prepare an executive engineering briefing on milestones, decisions, and risks.",
    defaultPrompt: "Write a concise project status summary covering Current State, Key Technical Decisions, Operational Health/SLAs, and Open Risks.",
  },
  {
    id: "architecture_doc",
    name: "Architecture Overview Doc",
    category: "Architecture",
    description: "Compile service boundaries, data stores, integrations, and security boundaries.",
    defaultPrompt: "Produce an architecture overview document detailing backend services, databases, APIs, authentication flow, and documented dependencies.",
  },
];

export async function executeWorkflow(options: {
  db: DatabaseSync;
  orgId: string;
  userId: string;
  templateId: string;
  title?: string;
  inputPrompt?: string;
  documentScopeId?: string | null;
  provider?: AIProvider;
}) {
  const template = WORKFLOW_TEMPLATES.find((t) => t.id === options.templateId);
  if (!template) {
    throw new Error("Selected workflow template was not found.");
  }

  const prompt = (options.inputPrompt || "").trim() || template.defaultPrompt;
  const rag = await runRagPipeline({
    db: options.db,
    userId: options.userId,
    orgId: options.orgId,
    question: `${template.name}: ${prompt}\nFormat the output cleanly with Markdown headings, concise bullet points, and inline citations like [1]. Never fabricate missing details or claim external actions were executed.`,
    documentScopeId: options.documentScopeId,
    topK: 8,
    minScore: 0.15,
    provider: options.provider,
  });

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = (options.title || template.name).trim().slice(0, 140);

  options.db
    .prepare(`
      INSERT INTO workflow_runs (
        id, org_id, user_id, template_id, template_name, title, input_prompt,
        document_scope_id, output_markdown, citations_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
    `)
    .run(
      id,
      options.orgId,
      options.userId,
      template.id,
      template.name,
      title,
      prompt,
      options.documentScopeId ?? null,
      rag.answer,
      JSON.stringify(rag.citations),
      now,
      now
    );

  return formatWorkflowRun(options.db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(id));
}

export function formatWorkflowRun(row: any) {
  return {
    id: row.id,
    templateId: row.template_id,
    templateName: row.template_name,
    title: row.title,
    inputPrompt: row.input_prompt,
    documentScopeId: row.document_scope_id || null,
    outputMarkdown: row.output_markdown,
    citations: JSON.parse(row.citations_json || "[]"),
    status: row.status,
    approvalNote: row.approval_note || null,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
