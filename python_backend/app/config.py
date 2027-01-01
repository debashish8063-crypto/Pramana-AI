"""Configuration loader for the Pramana AI Python backend."""

from __future__ import annotations

import os
import re
import secrets
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

DEFAULT_EMBEDDING_MODEL = "gemini-embedding-2"
_EMBEDDING_MODEL_RE = re.compile(r"^(models/)?gemini-embedding-[\w.-]+$")


def resolve_embedding_model(raw: str | None) -> str:
    """Validate EMBEDDING_MODEL and fall back safely if an invalid value is injected."""
    value = (raw or "").strip()
    if not value:
        return DEFAULT_EMBEDDING_MODEL
    if not _EMBEDDING_MODEL_RE.match(value):
        print(
            f"[Config] Ignoring invalid EMBEDDING_MODEL='{value}'; "
            f"falling back to '{DEFAULT_EMBEDDING_MODEL}'."
        )
        return DEFAULT_EMBEDDING_MODEL
    return value.removeprefix("models/")


@dataclass(frozen=True)
class Settings:
    port: int = int(os.getenv("PORT", "8000"))
    db_path: Path = Path(os.getenv("SQLITE_DB_PATH", "./data/pramana.db")).resolve()
    jwt_secret: str = (
        os.getenv("JWT_SECRET", "")
        if len(os.getenv("JWT_SECRET", "")) >= 16
        else secrets.token_hex(32)
    )
    jwt_expires_seconds: int = int(os.getenv("JWT_EXPIRES_SECONDS", str(60 * 60 * 12)))
    max_file_size_bytes: int = int(os.getenv("MAX_UPLOAD_BYTES", str(15 * 1024 * 1024)))
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    llm_model: str = os.getenv("LLM_MODEL", "gemini-2.5-flash")
    embedding_model: str = resolve_embedding_model(os.getenv("EMBEDDING_MODEL"))
    cors_origins: list[str] = field(
        default_factory=lambda: [
            origin.strip()
            for origin in os.getenv("CORS_ORIGINS", "*").split(",")
            if origin.strip()
        ]
    )
    chunk_size_chars: int = int(os.getenv("CHUNK_SIZE_CHARS", "1100"))
    chunk_overlap_chars: int = int(os.getenv("CHUNK_OVERLAP_CHARS", "180"))
    rag_top_k: int = int(os.getenv("RAG_TOP_K", "6"))
    rag_min_score: float = float(os.getenv("RAG_MIN_SCORE", "0.22"))


settings = Settings()
