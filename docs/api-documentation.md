# Pramana AI — REST API Reference

Base URL: `/api`  
All routes except `/api/health`, `/api/auth/register`, `/api/auth/login`, and `/auth/callback` require `Authorization: Bearer <jwt_token>`.

## Authentication & Organizations

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public | Create user + org/workspace (or join via `inviteToken`) |
| `POST` | `/api/auth/login` | Public | Authenticate user and issue HS256 JWT |
| `GET` | `/api/auth/me` | Auth | Fetch current user, org, and effective role |
| `GET` / `PATCH` | `/api/org` | Auth / `admin+` | Read or rename organization |
| `GET` / `POST` | `/api/org/workspaces` | Auth / `admin+` | List or create workspaces |
| `GET` / `POST` / `DELETE` | `/api/org/teams` | Auth / `admin+` | Manage teams |
| `GET` | `/api/org/members` | Auth | List organization members and roles |
| `PATCH` | `/api/org/members/:userId/role` | `admin+` | Update member RBAC role and team assignment |
| `GET` / `POST` / `DELETE` | `/api/org/invitations` | `admin+` | Create one-time SHA-256 hashed invitations or revoke |
| `GET` | `/api/org/audit-logs` | `admin+` | Fetch organization audit log entries |

## Knowledge Base & Documents

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/documents` | Auth | List org workspace docs and user's private docs |
| `POST` | `/api/documents/upload` | `editor+` | Upload PDF/DOCX/TXT/MD with magic-byte validation |
| `POST` | `/api/documents/sample` | `editor+` | Load 5 sample engineering corpus documents |
| `GET` | `/api/documents/:id/versions` | Auth | Fetch document version history |
| `POST` | `/api/documents/:id/version` | `editor+` | Upload replacement version, reindex, trigger Change Impact |
| `POST` | `/api/documents/:id/reindex` | `editor+` | Re-chunk and re-embed document text |
| `POST` | `/api/documents/:id/analyze` | `editor+` | Extract graph entities/edges and project memory |
| `PATCH` | `/api/documents/:id/visibility` | `editor+` | Toggle `workspace` vs `private` visibility |
| `GET` | `/api/documents/:id/chunks` | Auth | Inspect indexed chunks and vector metadata |
| `DELETE` | `/api/documents/:id` | `editor+` | Delete document, vectors, graph edges, contradictions, memory links |

## Investigations (RAG)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` / `POST` | `/api/chat/sessions` | List or create investigation threads |
| `PATCH` / `DELETE` | `/api/chat/sessions/:id` | Update scope/title or delete thread |
| `GET` | `/api/chat/sessions/:id/messages` | History with citations, related entities, conflicts, uncertainty warnings |
| `POST` | `/api/chat/ask` | Grounded RAG query (`stream: true` for SSE) |

## Intelligence Modules

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/dashboard/overview` | Auth | Live org-scoped metrics across all modules |
| `GET` | `/api/intelligence/graph` | Auth | Filterable knowledge graph (`entityType`, `documentId`, `search`) |
| `POST` | `/api/intelligence/graph/extract/:documentId` | `editor+` | Extract evidence-verified graph for one document |
| `POST` | `/api/intelligence/graph/extract-all` | `editor+` | Extract graph across workspace documents |
| `GET` | `/api/intelligence/contradictions` | Auth | List Trust Center findings |
| `POST` | `/api/intelligence/contradictions/scan` | `editor+` | Scan cross-doc pairs for contradictions |
| `PATCH` | `/api/intelligence/contradictions/:id` | `editor+` | Update human review status and note |
| `GET` | `/api/intelligence/architecture` | Auth | Verified architecture graph slice |
| `POST` | `/api/intelligence/architecture/explain` | Auth | Grounded architecture Q&A |
| `GET` / `POST` | `/api/intelligence/incidents` & `/analyze` | Auth / `editor+` | List or analyze incident reports/logs |
| `GET` | `/api/intelligence/incidents/:id/similar` | Auth | Similar past incidents by shared services & terms |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/intelligence/memory` | Auth / `editor+` | Project memory ADRs, requirements, issues, milestones |
| `GET` / `PATCH` | `/api/intelligence/impacts` | Auth / `editor+` | Version diffs and confirmed/inferred downstream impacts |
| `GET` | `/api/intelligence/workflows/templates` | Auth | List 9 workflow templates |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/intelligence/workflows/runs` | Auth / `editor+` | Execute, edit, approve, or delete workflow drafts |

## GitHub Intelligence

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/github/status` | Auth | OAuth configuration, connection status, synced repos |
| `GET` | `/api/github/auth/url` | Auth | Initiate popup OAuth 2.0 flow with CSRF state cookie |
| `GET` | `/auth/callback` | Public | Root callback handler exchanging code & posting same-origin message |
| `GET` | `/api/github/repos` | Auth | List accessible GitHub repositories |
| `POST` | `/api/github/repos/connect` | `editor+` | Add repository to workspace |
| `POST` | `/api/github/repos/:id/sync` | `editor+` | Sync README/Markdown docs into Knowledge Base |
| `DELETE` | `/api/github/repos/:id` | `editor+` | Remove connected repository |
| `POST` | `/api/github/disconnect` | Auth | Delete stored OAuth token |
