# Pramana AI — System Architecture

## Overview

Pramana AI is a full-stack Retrieval-Augmented Generation (RAG) knowledge assistant designed around strict user isolation, verifiable inline citations, and prompt-injection resilience.

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        React 19 + TypeScript SPA                       │
│     AuthScreen   │   ChatWorkspace   │   DocumentsView   │   Dashboard │
│         In-Memory JWT Bearer Token + SSE Streaming Reader              │
└─────────────────────────────────┬──────────────────────────────────────┘
                                  │ HTTPS / REST + SSE
                                  ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     Express + TypeScript API Server                    │
│   Security Headers · CORS Allowlist · Sliding-Window Rate Limiter      │
│   scrypt Password Auth · HS256 JWT Verification · Zod Validation       │
├──────────────────┬────────────────────────┬────────────────────────────┤
│  Document Layer  │      RAG Pipeline      │      Dashboard Analytics   │
│  - Magic-byte    │  1. Embed query        │  - Document & chunk counts │
│    validation    │  2. Hybrid vector +    │  - Grounded response rate  │
│  - PDF (unpdf)   │     lexical search     │  - Latency aggregations    │
│  - DOCX (mammoth)│  3. user_id filtering  │  - 7-day query activity    │
│  - TXT/MD        │  4. Injection defense  │  - Recent activity log     │
│  - Semantic      │  5. Stream answer      │                            │
│    chunker       │  6. Verify citations   │                            │
└────────┬─────────┴───────────┬────────────┴─────────────┬──────────────┘
         │                     │                          │
         ▼                     ▼                          ▼
┌─────────────────┐  ┌──────────────────┐       ┌────────────────────────┐
│ SQLite Relational│  │ VectorStore Iface│       │  Gemini Server Client  │
│ (users, docs,   │  │ - Local cosine + │       │  - gemini-embedding-2  │
│  chunks, chats, │  │   lexical index  │       │  - gemini-helium       │
│  activity logs) │  │ - Qdrant drop-in │       │    Interactions API    │
└─────────────────┘  └──────────────────┘       └────────────────────────┘
```

## Runtime vs. Production Container Stack

- **Live Runtime**: Node.js 22 + Express + `node:sqlite` WAL database + persistent cosine/lexical vector store (`LocalSqliteVectorStore`) + server-side `@google/genai` (`gemini-embedding-2` and `gemini-helium` Interactions API).
- **Docker Compose Deployment (`infra/docker-compose.yml`)**: Provisions `app`, `postgres:16-alpine`, and `qdrant/qdrant:v1.12.5` with persistent volumes and health checks. Because `VectorStore` (`server/rag/vectorStore.ts`) and `AIProvider` (`server/rag/providers.ts`) are cleanly abstracted interfaces, swapping to Qdrant or alternative embedding/LLM providers leaves the ingestion and chat layers unchanged.

## Security Boundaries

1. **Authentication & Session Isolation**: Passwords are salted and hashed with `scrypt` (`N=16384, r=8, p=1`) and verified via `crypto.timingSafeEqual`. Signed HS256 JWTs are stored exclusively in browser memory (never `localStorage` or `sessionStorage`) and sent via `Authorization: Bearer`.
2. **Tenant / User Isolation**: Every relational query and vector similarity search enforces `WHERE user_id = ?` derived strictly from the verified JWT subject claim.
3. **Upload Hardening**: File uploads validate extension allowlists (`.pdf`, `.docx`, `.txt`, `.md`), MIME types, maximum size (15 MB), and binary magic bytes (`%PDF-`, `PK\x03\x04`, null-byte rejection for text).
4. **Prompt Injection Defense**: Retrieved excerpts are stripped of role-override directives and delimited inside `<untrusted_context>` blocks with system instructions prohibiting command execution from document contents.
5. **Safe Output Rendering**: Markdown answers render purely as React JSX nodes without `dangerouslySetInnerHTML`.
