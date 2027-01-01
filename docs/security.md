# Pramana AI — Security Architecture

## Authentication & Session Hygiene
- Passwords are hashed using per-user randomly salted `scrypt` (`N=16384, r=8, p=1`) and verified with `crypto.timingSafeEqual`.
- Application session tokens are HS256 JWTs signed with an environment secret (or ephemeral CSPRNG secret when unset) and kept strictly in JavaScript memory on the client.
- Organization invitations store only a SHA-256 hash of the one-time invite token.

## Tenant Isolation & RBAC
- Every database and vector search query enforces `org_id` isolation and document `visibility` (`workspace` vs `private`).
- Mutations (`upload`, `version`, `reindex`, `analyze`, `delete`, graph/memory extraction, contradiction scans, workflow runs, GitHub repo sync) require `editor` role or higher via `requireRole`.
- Organization administration (`rename`, workspaces, teams, member roles, invitations, audit logs) requires `admin` or `owner`.

## GitHub OAuth 2.0 Security
- Access tokens are exchanged and stored strictly server-side (`github_connections`) and never returned to the frontend.
- Popup OAuth uses a single-use CSPRNG `state` bound to a SHA-256 hashed `HttpOnly; Secure; SameSite=None` cookie scoped to `/auth/callback`.
- The callback HTML verifies `window.location.origin` on `postMessage` and immediately clears the state cookie.
- Redirect URIs are derived exclusively from `APP_URL`, never untrusted `Host` headers.

## Document Upload & Prompt Injection Defense
- Uploads are restricted to PDF, DOCX, TXT, and MD up to 15 MB with filename sanitization, MIME validation, and binary magic-byte checks.
- Untrusted document text is sanitized (`sanitizeUntrustedContext`) and wrapped inside `<untrusted_context>` delimiters before model calls.
- Knowledge graph extraction rejects any relationship whose `evidenceExcerpt` cannot be verified in the source document text.
- Markdown output is rendered strictly via React JSX without raw HTML injection (`dangerouslySetInnerHTML`).
