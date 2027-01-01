# Pramana AI — Python FastAPI Backend

This folder provides a complete, easy-to-read **Python** backend for Pramana AI using **FastAPI**, **SQLite**, and the official **`google-genai`** SDK. It exposes the same `/api/*` endpoints used by the React frontend.

## Run Locally

```bash
cd python_backend
python3 -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env and set GEMINI_API_KEY and JWT_SECRET
uvicorn app.main:app --reload --port 8000
```

## Deploy with Docker

```bash
docker build -t pramana-python-api ./python_backend
docker run -p 8000:8000 --env-file ./python_backend/.env pramana-python-api
```

## Connect the Frontend

When hosting the built frontend separately (for example on GitHub Pages, Netlify, or Vercel), set the build variable:

```bash
VITE_API_URL="https://your-python-backend-url"
```

If you build the frontend locally first (`npm run build` at the repo root), this FastAPI server also serves `../dist` automatically on the same port.
