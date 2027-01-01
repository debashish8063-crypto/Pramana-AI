import type {
  ChatMessage,
  ChatSession,
  CitationReference,
  DashboardOverview,
  DocumentChunk,
  DocumentItem,
  DocumentVersion,
  GraphResponse,
  MemoryRecord,
  OrgRole,
  RelatedEntity,
  User,
  WorkflowRun,
  WorkflowTemplate,
} from "../types/index.ts";

// Keep auth token strictly in memory — never persist raw bearer tokens in web storage.
let memoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

const API_BASE = ((import.meta as any).env?.VITE_API_URL || "").replace(/\/+$/, "");

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken) {
    headers.set("Authorization", `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(apiUrl(path), { ...options, headers });
  } catch {
    throw new Error(
      "Could not reach the Pramana AI backend API. Ensure the backend server is running and VITE_API_URL is set if hosted separately."
    );
  }

  if (res.status === 401 && memoryToken && !path.startsWith("/api/auth/")) {
    unauthorizedHandler?.();
  }

  const isJson = (res.headers.get("content-type") || "").includes("application/json");
  const payload = isJson ? await res.json() : null;

  if (!res.ok) {
    if (!isJson && (res.status === 404 || res.status === 405)) {
      throw new Error(
        "Backend API endpoint not found. Static hosts (like GitHub Pages) only serve the frontend — deploy the backend (Node or Python FastAPI) and set VITE_API_URL."
      );
    }
    throw new Error(payload?.error || `Request failed (${res.status}).`);
  }

  return payload as T;
}

export const api = {
  auth: {
    register: (body: {
      fullName: string;
      email: string;
      password: string;
      organizationName?: string;
      inviteToken?: string;
    }) =>
      request<{ user: User; token: string; expiresAt: number }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    login: (body: { email: string; password: string }) =>
      request<{ user: User; token: string; expiresAt: number }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
    me: () => request<{ user: User }>("/api/auth/me"),
  },

  org: {
    get: () =>
      request<{
        organization: {
          id: string;
          name: string;
          slug: string;
          createdAt: string;
          memberCount: number;
          workspaceCount: number;
          teamCount: number;
        };
        currentUserRole: OrgRole;
      }>("/api/org"),
    rename: (name: string) =>
      request<{ organization: { id: string; name: string; slug: string } }>("/api/org", {
        method: "PATCH",
        body: JSON.stringify({ name }),
      }),
    workspaces: () =>
      request<{ workspaces: Array<{ id: string; name: string; description: string; createdAt: string }> }>(
        "/api/org/workspaces"
      ),
    createWorkspace: (body: { name: string; description?: string }) =>
      request<{ workspace: { id: string; name: string; description: string; createdAt: string } }>(
        "/api/org/workspaces",
        { method: "POST", body: JSON.stringify(body) }
      ),
    teams: () =>
      request<{
        teams: Array<{ id: string; name: string; description: string; memberCount: number; createdAt: string }>;
      }>("/api/org/teams"),
    createTeam: (body: { name: string; description?: string }) =>
      request<{ team: { id: string; name: string; description: string; memberCount: number; createdAt: string } }>(
        "/api/org/teams",
        { method: "POST", body: JSON.stringify(body) }
      ),
    deleteTeam: (id: string) =>
      request<{ ok: boolean }>(`/api/org/teams/${encodeURIComponent(id)}`, { method: "DELETE" }),
    members: () =>
      request<{
        members: Array<{
          userId: string;
          email: string;
          fullName: string;
          role: OrgRole;
          teamId: string | null;
          teamName: string | null;
          joinedAt: string;
        }>;
      }>("/api/org/members"),
    updateMemberRole: (userId: string, body: { role: "admin" | "editor" | "viewer"; teamId?: string | null }) =>
      request<{ ok: boolean }>(`/api/org/members/${encodeURIComponent(userId)}/role`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    invitations: () =>
      request<{
        invitations: Array<{
          id: string;
          email: string;
          role: OrgRole;
          status: string;
          createdAt: string;
          expiresAt: string;
        }>;
      }>("/api/org/invitations"),
    createInvitation: (body: { email: string; role: "admin" | "editor" | "viewer" }) =>
      request<{
        invitation: {
          id: string;
          email: string;
          role: OrgRole;
          status: string;
          inviteToken: string;
          expiresAt: string;
        };
      }>("/api/org/invitations", { method: "POST", body: JSON.stringify(body) }),
    deleteInvitation: (id: string) =>
      request<{ ok: boolean }>(`/api/org/invitations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    auditLogs: () =>
      request<{
        logs: Array<{
          id: string;
          action: string;
          resourceType: string;
          summary: string;
          actorEmail: string;
          actorName: string;
          createdAt: string;
        }>;
      }>("/api/org/audit-logs"),
  },

  documents: {
    list: (params?: { q?: string; status?: string; sourceType?: string }) => {
      const qs = new URLSearchParams();
      if (params?.q) qs.set("q", params.q);
      if (params?.status) qs.set("status", params.status);
      if (params?.sourceType) qs.set("sourceType", params.sourceType);
      const query = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ documents: DocumentItem[] }>(`/api/documents${query}`);
    },
    upload: (file: File, opts?: { title?: string; visibility?: "workspace" | "private"; versionLabel?: string }) => {
      const formData = new FormData();
      formData.append("file", file);
      if (opts?.title) formData.append("title", opts.title);
      if (opts?.visibility) formData.append("visibility", opts.visibility);
      if (opts?.versionLabel) formData.append("versionLabel", opts.versionLabel);
      return request<{ document: DocumentItem }>("/api/documents/upload", {
        method: "POST",
        body: formData,
      });
    },
    uploadVersion: (id: string, file: File, opts?: { versionLabel?: string; changeNote?: string }) => {
      const formData = new FormData();
      formData.append("file", file);
      if (opts?.versionLabel) formData.append("versionLabel", opts.versionLabel);
      if (opts?.changeNote) formData.append("changeNote", opts.changeNote);
      return request<{ document: DocumentItem }>(
        `/api/documents/${encodeURIComponent(id)}/version`,
        { method: "POST", body: formData }
      );
    },
    versions: (id: string) =>
      request<{ versions: DocumentVersion[] }>(`/api/documents/${encodeURIComponent(id)}/versions`),
    reindex: (id: string) =>
      request<{ document: DocumentItem }>(`/api/documents/${encodeURIComponent(id)}/reindex`, {
        method: "POST",
      }),
    analyze: (id: string) =>
      request<{
        ok: boolean;
        graph: { entitiesCount: number; relationshipsCount: number; rejectedUnsupported: number };
        memoryRecords: number;
      }>(`/api/documents/${encodeURIComponent(id)}/analyze`, { method: "POST" }),
    setVisibility: (id: string, visibility: "workspace" | "private") =>
      request<{ document: DocumentItem }>(`/api/documents/${encodeURIComponent(id)}/visibility`, {
        method: "PATCH",
        body: JSON.stringify({ visibility }),
      }),
    loadSample: () =>
      request<{ documents: DocumentItem[]; skipped: string[]; message: string }>(
        "/api/documents/sample",
        { method: "POST" }
      ),
    chunks: (id: string) =>
      request<{
        document: { id: string; title: string; fileType: string; pageCount: number; docVersionLabel?: string };
        chunks: DocumentChunk[];
      }>(`/api/documents/${encodeURIComponent(id)}/chunks`),
    remove: (id: string) =>
      request<{ ok: boolean; deletedDocumentId: string; deletedVectors: number; deletedEdges?: number }>(
        `/api/documents/${encodeURIComponent(id)}`,
        { method: "DELETE" }
      ),
  },

  chat: {
    sessions: () => request<{ sessions: ChatSession[] }>("/api/chat/sessions"),
    createSession: (body?: { title?: string; documentScopeId?: string | null }) =>
      request<{ session: ChatSession }>("/api/chat/sessions", {
        method: "POST",
        body: JSON.stringify(body || {}),
      }),
    updateSession: (id: string, body: { title?: string; documentScopeId?: string | null }) =>
      request<{ session: ChatSession }>(`/api/chat/sessions/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteSession: (id: string) =>
      request<{ ok: boolean }>(`/api/chat/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    messages: (sessionId: string) =>
      request<{ messages: ChatMessage[] }>(
        `/api/chat/sessions/${encodeURIComponent(sessionId)}/messages`
      ),
    clearSession: (sessionId: string) =>
      request<{ ok: boolean }>(`/api/chat/sessions/${encodeURIComponent(sessionId)}/clear`, {
        method: "POST",
      }),
    async askStream(params: {
      sessionId?: string;
      question: string;
      documentScopeId?: string | null;
      signal?: AbortSignal;
      onSession?: (sessionId: string) => void;
      onDelta: (text: string) => void;
      onDone: (payload: {
        sessionId: string;
        answer: string;
        citations: CitationReference[];
        relatedEntities?: RelatedEntity[];
        uncertaintyWarning?: string | null;
        grounded: boolean;
        refused: boolean;
        retrievalMs: number;
        generationMs: number;
        totalMs: number;
        model: string;
      }) => void;
    }) {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (memoryToken) headers.set("Authorization", `Bearer ${memoryToken}`);

      const res = await fetch(apiUrl("/api/chat/ask"), {
        method: "POST",
        headers,
        signal: params.signal,
        body: JSON.stringify({
          sessionId: params.sessionId,
          question: params.question,
          documentScopeId: params.documentScopeId,
          stream: true,
        }),
      });

      if (res.status === 401 && memoryToken) {
        unauthorizedHandler?.();
      }

      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.error || `Query failed (${res.status}).`);
      }

      if (!res.body) {
        throw new Error("Streaming response body is unavailable.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";

        for (const frame of frames) {
          if (!frame.trim()) continue;
          let eventType = "message";
          let dataLine = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLine += line.slice(5).trim();
            }
          }
          if (!dataLine) continue;
          const parsed = JSON.parse(dataLine);

          if (eventType === "session" && parsed.sessionId) {
            params.onSession?.(parsed.sessionId);
          } else if (eventType === "delta" && typeof parsed.text === "string") {
            params.onDelta(parsed.text);
          } else if (eventType === "done") {
            params.onDone(parsed);
          } else if (eventType === "error") {
            throw new Error(parsed.error || "Streaming error occurred.");
          }
        }
      }
    },
  },

  dashboard: {
    overview: () => request<DashboardOverview>("/api/dashboard/overview"),
  },

  intelligence: {
    graph: (params?: { entityType?: string; documentId?: string; relationType?: string; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.entityType) qs.set("entityType", params.entityType);
      if (params?.documentId) qs.set("documentId", params.documentId);
      if (params?.relationType) qs.set("relationType", params.relationType);
      if (params?.search) qs.set("search", params.search);
      const q = qs.toString() ? `?${qs.toString()}` : "";
      return request<GraphResponse>(`/api/intelligence/graph${q}`);
    },
    extractGraphAll: () =>
      request<{
        processedDocuments: number;
        entitiesCount: number;
        relationshipsCount: number;
        rejectedUnsupported: number;
      }>("/api/intelligence/graph/extract-all", { method: "POST" }),
    extractGraphDoc: (documentId: string) =>
      request<{ entitiesCount: number; relationshipsCount: number; rejectedUnsupported: number }>(
        `/api/intelligence/graph/extract/${encodeURIComponent(documentId)}`,
        { method: "POST" }
      ),

    memory: (params?: { recordType?: string; status?: string; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.recordType) qs.set("recordType", params.recordType);
      if (params?.status) qs.set("status", params.status);
      if (params?.search) qs.set("search", params.search);
      const q = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ records: MemoryRecord[] }>(`/api/intelligence/memory${q}`);
    },
    extractMemoryAll: () =>
      request<{ processedDocuments: number; extractedCount: number }>(
        "/api/intelligence/memory/extract-all",
        { method: "POST" }
      ),
    createMemory: (body: {
      recordType: MemoryRecord["recordType"];
      projectName: string;
      title: string;
      rationale: string;
      alternatives?: string[];
      status?: MemoryRecord["status"];
      decidedAt?: string;
    }) =>
      request<{ record: MemoryRecord }>("/api/intelligence/memory", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateMemory: (
      id: string,
      body: { status: MemoryRecord["status"]; supersededBy?: string | null }
    ) =>
      request<{ record: MemoryRecord }>(`/api/intelligence/memory/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteMemory: (id: string) =>
      request<{ ok: boolean }>(`/api/intelligence/memory/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),

    workflowTemplates: () =>
      request<{ templates: WorkflowTemplate[] }>("/api/intelligence/workflows/templates"),
    workflowRuns: () => request<{ runs: WorkflowRun[] }>("/api/intelligence/workflows/runs"),
    runWorkflow: (body: {
      templateId: string;
      title?: string;
      inputPrompt?: string;
      documentScopeId?: string | null;
    }) =>
      request<{ run: WorkflowRun }>("/api/intelligence/workflows/run", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateWorkflowRun: (
      id: string,
      body: { title?: string; outputMarkdown?: string; status?: WorkflowRun["status"]; approvalNote?: string }
    ) =>
      request<{ run: WorkflowRun }>(`/api/intelligence/workflows/runs/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteWorkflowRun: (id: string) =>
      request<{ ok: boolean }>(`/api/intelligence/workflows/runs/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  },
};
