# Pramana AI — Enterprise Knowledge Intelligence Platform

*Your organization's knowledge, connected and intelligent.*

Pramana AI transforms scattered internal documents, architecture specs, post-mortems, and decision records into connected, verifiable, and actionable engineering intelligence.

## Core Modules

- **Overview**: Real-time organization metrics across documents, indexed chunks, knowledge graph entities/edges, investigations, project memory, and workflow runs.
- **Knowledge Base**: Drag-and-drop upload for PDF, DOCX, TXT, and Markdown files (up to 15 MB) with magic-byte validation, version history, workspace/private visibility controls, reindexing, and full vector/graph cleanup on delete.
- **Investigations**: Multi-session streaming RAG workspace with version-tracked citations, connected graph entities, and uncertainty notices.
- **Knowledge Graph**: Interactive studio extracting 12 entity types and 9 relationship types backed strictly by verbatim supporting evidence excerpts, with Force, Radial, Cluster, and Hierarchy layouts, pan/zoom, draggable nodes, hop-based neighborhood isolation, minimap, SVG/JSON export, and evidence inspector.
- **Project Memory**: Captures ADRs, rationale, rejected alternatives, requirements, unresolved issues, milestones, and tasks with superseded status tracking.
- **Workflows**: Reusable citation-grounded templates saved as editable drafts with explicit human approval states.
- **Settings**: Organizations, workspaces, teams, member RBAC roles (`owner`, `admin`, `editor`, `viewer`), one-time hashed invitations, and audit logs.

## Architecture Notes

- **Live Runtime Stack**: Express 4 + TypeScript + `node:sqlite` (WAL mode) + `LocalSqliteVectorStore` (cosine + lexical hybrid reranking + deduplication) + server-side Gemini (`gemini-helium` & `gemini-embedding-2`).
- **Self-Hosted Container Target**: `infra/docker-compose.yml` provisions PostgreSQL 16 and Qdrant alongside the non-root Docker build for production deployments.

## Quick Start

```bash
npm install
cp .env.example .env
# Configure GEMINI_API_KEY (and optionally GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)
npm run dev
```

| Script | Description |
| :--- | :--- |
| `npm run dev` | Start full-stack server on port `3000` |
| `npm test` | Run automated unit & API integration tests |
| `npm run lint` | Run TypeScript type check (`tsc --noEmit`) |
| `npm run build` | Build production frontend (`dist/`) |

## Documentation

- [Architecture Overview](docs/architecture.md)
- [REST API Reference](docs/api-documentation.md)
- [Security Architecture](docs/security.md)
- [Testing Guide](docs/testing.md)
- [Deployment Guide](docs/deployment.md)

## License

MIT License
