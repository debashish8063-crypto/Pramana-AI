# Pramana AI — Deployment Guide

## Environment Variables

Copy `.env.example` to `.env` (never commit `.env` to Git):

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes | Server-side Gemini API key for `gemini-helium` and `gemini-embedding-2` |
| `JWT_SECRET` | Recommended | 32+ byte random string for signing JWTs across restarts |
| `PORT` | No | HTTP listen port (default `3000`) |
| `NODE_ENV` | No | Set to `production` when serving built `dist/` |
| `SQLITE_DB_PATH` | No | Path to persistent SQLite file (default `./data/nexus.db`) |
| `MAX_UPLOAD_BYTES` | No | Upload limit in bytes (default `15728640` / 15 MB) |
| `CORS_ORIGINS` | No | Comma-separated allowed cross-origin URLs |
| `LLM_MODEL` | No | Default `gemini-helium` |
| `EMBEDDING_MODEL` | No | Default `gemini-embedding-2` |

## Option 1: Docker Compose (Recommended for Self-Hosting)

```bash
cp .env.example .env
# Generate a strong JWT secret:
# openssl rand -hex 32
docker compose -f infra/docker-compose.yml up --build -d
```

Check health:

```bash
curl http://localhost:3000/api/health
```

Persistent volumes are provisioned automatically for `/app/data`, PostgreSQL 16, and Qdrant storage.

## Option 2: Single Container / Cloud Run

Build and run the multi-stage non-root container:

```bash
docker build -t nexus-ai .
docker run -d -p 3000:3000 \
  -e NODE_ENV=production \
  -e GEMINI_API_KEY="YOUR_KEY" \
  -e JWT_SECRET="YOUR_32_BYTE_SECRET" \
  -v nexus_data:/app/data \
  --name nexus-ai nexus-ai
```

## Production Checklist

- Terminate TLS/HTTPS at your reverse proxy (Caddy, Nginx, Cloudflare, or Cloud Run).
- Set a persistent `JWT_SECRET` so active sessions survive container restarts.
- Disable request buffering (`proxy_buffering off;`) on your reverse proxy for smooth SSE streaming on `POST /api/chat/ask`.
- Back up `/app/data/nexus.db` (or PostgreSQL/Qdrant volumes when using those adapters).
