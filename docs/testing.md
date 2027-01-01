# Pramana AI — Testing & Verification Guide

## Running Automated Tests

```bash
npm test
```

The test suite (`server/tests/nexus.test.ts`) uses Node's built-in test runner executed via `tsx --test` against an isolated in-memory SQLite database and deterministic `AIProvider` test double so CI runs fast, offline, and never mutates local data.

## Covered Scenarios (9 Tests)

1. **Authentication & Security**
   - Password hashing (`scrypt` salt uniqueness, constant-time verification)
   - JWT signing, valid verification, tampered signature rejection, malformed token rejection
   - User registration, duplicate email conflict (`409`), invalid login (`401`), missing Bearer token (`401`)
2. **Document Validation & Extraction**
   - Filename sanitization (path traversal stripping)
   - File type allowlist & MIME enforcement
   - PDF magic-byte spoof rejection (`%PDF-`)
   - Binary null-byte rejection in `.txt` uploads
   - Real TXT/Markdown text extraction
3. **Chunking & Vector Retrieval**
   - Heading-aware overlapping semantic chunk creation with page numbers and section titles
   - Cosine similarity math and hybrid semantic+lexical ranking
   - User-level isolation (cross-user chunk search, inspection, and deletion blocked)
4. **RAG Engine**
   - Prompt-injection directive neutralization inside `<untrusted_context>`
   - Grounded answer generation and `[n]` inline citation accuracy (out-of-range markers ignored)
   - Deterministic refusal when retrieved chunks fail the relevance threshold
5. **Cascade Deletion & Error Handling**
   - Deleting a document removes all associated vector embeddings
   - Malformed JSON (`400`) and unknown API routes (`404`) return sanitized error payloads

## Live Smoke Verification

When `GEMINI_API_KEY` is configured:
1. Start the server (`npm run dev` on port `3000`).
2. Verify `GET /api/health` returns `status: "ok"`.
3. Register a user, load sample enterprise documents via `POST /api/documents/sample`, and run an SSE streaming RAG query via `POST /api/chat/ask`.
4. Confirm inline citations (`[1]`, `[2]`) and out-of-scope refusal behavior.
