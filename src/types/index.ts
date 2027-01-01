export type OrgRole = "owner" | "admin" | "editor" | "viewer";

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: OrgRole;
  orgId: string;
  workspaceId: string;
  orgName: string;
}

export interface DocumentItem {
  id: string;
  userId?: string;
  orgId?: string;
  workspaceId?: string | null;
  visibility: "workspace" | "private";
  sourceType: "upload" | "sample" | string;
  sourceRef: string | null;
  versionNumber: number;
  docVersionLabel: string;
  title: string;
  filename: string;
  fileType: "pdf" | "docx" | "txt";
  fileSize: number;
  mimeType: string;
  sha256: string;
  status: "processing" | "ready" | "failed";
  errorMessage: string | null;
  pageCount: number;
  charCount: number;
  chunkCount: number;
  embeddingModel: string;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersion {
  id: string;
  versionNumber: number;
  versionLabel: string;
  sha256: string;
  fileSize: number;
  charCount: number;
  chunkCount: number;
  changeNote: string;
  createdAt: string;
}

export interface DocumentChunk {
  id: string;
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  tokenEstimate: number;
  embeddingDim: number;
  createdAt: string;
}

export interface RelatedEntity {
  id: string;
  name: string;
  entityType: string;
  description: string;
}

export interface CitationReference {
  citationNumber: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  filename: string;
  fileType: string;
  sourceType?: string;
  versionNumber?: number;
  docVersionLabel?: string;
  pageNumber: number;
  chunkIndex: number;
  sectionTitle: string | null;
  score: number;
  vectorScore: number;
  lexicalScore: number;
  excerpt: string;
  citedInAnswer: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  documentScopeId: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  citations: CitationReference[];
  relatedEntities?: RelatedEntity[];
  uncertaintyWarning?: string | null;
  retrievalMs: number;
  generationMs: number;
  totalMs: number;
  grounded: boolean;
  model: string | null;
  createdAt: string;
}

export interface DashboardOverview {
  metrics: {
    totalDocuments: number;
    readyDocuments: number;
    processingDocuments: number;
    failedDocuments: number;
    totalChunks: number;
    totalPages: number;
    totalBytes: number;
    totalEntities: number;
    totalRelationships: number;
    totalDecisions: number;
    totalWorkflowRuns: number;
    totalSessions: number;
    totalQueries: number;
    groundedRate: number | null;
    avgLatencyMs: number;
    avgRetrievalMs: number;
  };
  docsByType: Array<{ fileType: string; count: number; chunks: number }>;
  topDocs: Array<{
    id: string;
    title: string;
    fileType: string;
    sourceType: string;
    docVersionLabel: string;
    versionNumber: number;
    chunkCount: number;
    pageCount: number;
    status: string;
    visibility: string;
    updatedAt: string;
  }>;
  recentInvestigations: Array<{
    id: string;
    title: string;
    updatedAt: string;
    messageCount: number;
  }>;
  recentWorkflows: Array<{
    id: string;
    title: string;
    templateName: string;
    status: string;
    updatedAt: string;
  }>;
  querySeries: Array<{ day: string; label: string; count: number }>;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    resourceId: string | null;
    summary: string;
    createdAt: string;
  }>;
}

export interface GraphNode {
  id: string;
  name: string;
  entityType: string;
  description: string;
  degree: number;
  inDegree?: number;
  outDegree?: number;
  documentIds?: string[];
  documentCount?: number;
}

export interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relationType: string;
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  evidenceExcerpt: string;
  confidence: number;
  createdAt: string;
}

export interface GraphResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  nodeCountsByType?: Record<string, number>;
  edgeCountsByType?: Record<string, number>;
}

export interface MemoryRecord {
  id: string;
  documentId: string | null;
  documentTitle: string | null;
  recordType: "decision" | "requirement" | "unresolved_issue" | "milestone" | "task";
  projectName: string;
  title: string;
  rationale: string;
  alternatives: string[];
  status: "active" | "superseded" | "open" | "resolved";
  supersededBy: string | null;
  decidedAt: string | null;
  evidenceExcerpt: string;
  createdAt: string;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  defaultPrompt: string;
}

export interface WorkflowRun {
  id: string;
  templateId: string;
  templateName: string;
  title: string;
  inputPrompt: string;
  documentScopeId: string | null;
  outputMarkdown: string;
  citations: CitationReference[];
  status: "draft" | "approved" | "rejected";
  approvalNote: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NavTab =
  | "overview"
  | "documents"
  | "investigations"
  | "graph"
  | "memory"
  | "workflows"
  | "settings";
