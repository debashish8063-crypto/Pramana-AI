"""Document validation, text extraction (PDF/DOCX/TXT/MD), and overlapping chunking."""

from __future__ import annotations

import io
import re
from dataclasses import dataclass

from docx import Document as DocxDocument
from pypdf import PdfReader

from .config import settings

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}


@dataclass
class TextChunk:
    index: int
    heading: str
    content: str


def validate_file_bytes(filename: str, data: bytes) -> str:
    lower = filename.lower()
    ext = "." + lower.rsplit(".", 1)[-1] if "." in lower else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError("Unsupported file type. Upload PDF, DOCX, TXT, or MD files.")
    if len(data) == 0:
        raise ValueError("Uploaded file is empty.")
    if len(data) > settings.max_file_size_bytes:
        raise ValueError("File exceeds the 15 MB upload limit.")

    if ext == ".pdf" and not data.startswith(b"%PDF-"):
        raise ValueError("Invalid PDF signature (magic bytes mismatch).")
    if ext == ".docx" and not data.startswith(b"PK"):
        raise ValueError("Invalid DOCX archive signature.")

    return ext


def extract_text(ext: str, data: bytes) -> str:
    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(data))
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n\n".join(p.strip() for p in pages if p.strip()).strip()
    if ext == ".docx":
        doc = DocxDocument(io.BytesIO(data))
        lines = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        return "\n\n".join(lines).strip()
    return data.decode("utf-8", errors="replace").strip()


_HEADING_RE = re.compile(r"^(#{1,4}\s+.+|[A-Z][A-Za-z0-9 &/_-]{2,60}:)$")


def split_into_chunks(
    text: str,
    chunk_size: int | None = None,
    overlap: int | None = None,
) -> list[TextChunk]:
    size = chunk_size or settings.chunk_size_chars
    ovlp = min(overlap or settings.chunk_overlap_chars, size // 3)
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
    if not paragraphs:
        return []

    chunks: list[TextChunk] = []
    current_heading = ""
    buffer = ""

    def flush() -> None:
        nonlocal buffer
        cleaned = buffer.strip()
        if cleaned:
            chunks.append(TextChunk(index=len(chunks), heading=current_heading, content=cleaned))
        buffer = cleaned[-ovlp:] if ovlp > 0 and len(cleaned) > ovlp else ""

    for para in paragraphs:
        if _HEADING_RE.match(para.splitlines()[0].strip()):
            current_heading = para.splitlines()[0].lstrip("#").strip()

        if len(buffer) + len(para) + 2 <= size:
            buffer = f"{buffer}\n\n{para}".strip()
        else:
            if buffer.strip():
                flush()
            while len(para) > size:
                part = para[:size]
                chunks.append(TextChunk(index=len(chunks), heading=current_heading, content=part.strip()))
                para = para[size - ovlp :]
            buffer = para

    if buffer.strip():
        chunks.append(TextChunk(index=len(chunks), heading=current_heading, content=buffer.strip()))

    return chunks
