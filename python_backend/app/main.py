"""Pramana AI — FastAPI backend implementing the full Enterprise Knowledge Intelligence API."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .ai_service import (
    cosine_similarity,
    embed_texts,
    extract_citations,
    generate_grounded_answer,
    generate_json,
    lexical_overlap,
)
from .config import settings
from .db import db, log_audit, new_id, now_iso
from .documents import extract_text, split_into_chunks, validate_file_bytes
from .security import (
    get_current_user,
    hash_password,
    hash_token,
    require_role,
    sanitize_filename,
    serialize_user,
    sign_jwt,
    verify_password,
)

app = FastAPI(title="Pramana AI API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins if settings.cors_origins != ["*"] else ["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


WORKFLOW_TEMPLATES = [
    {
        "id": "exec-brief",
        "name": "Executive Brief",
        "description": "Summarize key facts, decisions, and risks grounded in workspace docs.",
        "prompt": "Create a concise executive brief covering key facts, decisions, and open risks with inline citations.",
    },
    {
        "id": "onboarding-guide",
        "name": "Onboarding Guide",
        "description": "Generate a structured technical onboarding guide from internal documentation.",
        "prompt": "Write a clear onboarding guide summarizing architecture, workflows, and key terminology with inline citations.",
    },
    {
        "id": "decision-audit",
        "name": "Decision Summary",
        "description": "Compile key decisions, rationale, and trade-offs from indexed documents.",
        "prompt": "Summarize major project decisions, rationale, and open questions with inline citations.",
    },
    {
        "id": "faq-builder",
        "name": "Knowledge Base FAQ",
        "description": "Produce verifiable frequently asked questions backed by source excerpts.",
        "prompt": "Draft 6 to 8 accurate FAQs answered strictly from the workspace documents with inline citations.",
    },
]


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "pramana-ai",
        "runtime": "python-fastapi",
        "platform": "Enterprise Knowledge Intelligence Platform",
        "llmModel": settings.llm_model,
        "embeddingModel": settings.embedding_model,
        "timestamp": now_iso(),
    }


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------


class RegisterRequest(BaseModel):
    fullName: str = Field(min_length=2)
    email: str = Field(min_length=3)
    password: str = Field(min_length=8)
    organizationName: str | None = None
    inviteToken: str | None = None


class LoginRequest(BaseModel):
    email: str
    password: str


@app.post("/api/auth/register")
def register(body: RegisterRequest) -> dict[str, Any]:
    conn = db()
    email = body.email.strip().lower()
    if conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    now = now_iso()
    user_id = new_id()
    role = "owner"
    org_id: str | None = None
    workspace_id: str | None = None

    if body.inviteToken:
        invite = conn.execute(
            "SELECT * FROM invitations WHERE token_hash = ? AND accepted_at IS NULL",
            (hash_token(body.inviteToken.strip()),),
        ).fetchone()
        if not invite:
            raise HTTPException(status_code=400, detail="Invalid or already-used invite token.")
        org_id = invite["org_id"]
        role = invite["role"]
        ws = conn.execute("SELECT id FROM workspaces WHERE org_id = ? LIMIT 1", (org_id,)).fetchone()
        workspace_id = ws["id"] if ws else None
        conn.execute("UPDATE invitations SET accepted_at = ? WHERE id = ?", (now, invite["id"]))
    else:
        org_id = new_id()
        workspace_id = new_id()
        org_name = (body.organizationName or "").strip() or f"{body.fullName.split()[0]}'s Organization"
        slug = f"{re.sub(r'[^a-z0-9]+', '-', org_name.lower()).strip('-')[:24] or 'org'}-{org_id[:6]}"
        conn.execute(
            "INSERT INTO organizations (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
            (org_id, org_name, slug, now),
        )
        conn.execute(
            "INSERT INTO workspaces (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)",
            (workspace_id, org_id, "Engineering Knowledge", "Primary shared knowledge repository", now),
        )

    conn.execute(
        """
        INSERT INTO users (id, email, full_name, password_hash, org_id, default_workspace_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, email, body.fullName.strip(), hash_password(body.password), org_id, workspace_id, now),
    )
    conn.execute(
        "INSERT INTO org_memberships (id, org_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)",
        (new_id(), org_id, user_id, role, now),
    )
    conn.commit()
    log_audit(org_id, user_id, "user.register", "user", user_id, {"email": email})

    row = conn.execute(
        """
        SELECT u.id, u.email, u.full_name, u.org_id, u.default_workspace_id,
               o.name AS org_name, m.role
        FROM users u
        JOIN organizations o ON o.id = u.org_id
        JOIN org_memberships m ON m.org_id = u.org_id AND m.user_id = u.id
        WHERE u.id = ?
        """,
        (user_id,),
    ).fetchone()
    token, expires_at = sign_jwt(user_id, email, org_id, role)
    return {"user": serialize_user(row), "token": token, "expiresAt": expires_at}


@app.post("/api/auth/login")
def login(body: LoginRequest) -> dict[str, Any]:
    conn = db()
    email = body.email.strip().lower()
    row = conn.execute(
        """
        SELECT u.id, u.email, u.full_name, u.password_hash, u.org_id, u.default_workspace_id,
               o.name AS org_name, COALESCE(m.role, 'editor') AS role
        FROM users u
        LEFT JOIN organizations o ON o.id = u.org_id
        LEFT JOIN org_memberships m ON m.org_id = u.org_id AND m.user_id = u.id
        WHERE u.email = ?
        """,
        (email,),
    ).fetchone()
    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    token, expires_at = sign_jwt(row["id"], row["email"], row["org_id"], row["role"])
    return {"user": serialize_user(row), "token": token, "expiresAt": expires_at}


@app.post("/api/auth/logout")
def logout(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    log_audit(user["orgId"], user["id"], "user.logout", "user", user["id"])
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


# ---------------------------------------------------------------------------
# Organization & RBAC Settings
# ---------------------------------------------------------------------------


@app.get("/api/org")
def get_org(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    org = db().execute("SELECT * FROM organizations WHERE id = ?", (user["orgId"],)).fetchone()
    workspaces = db().execute("SELECT * FROM workspaces WHERE org_id = ?", (user["orgId"],)).fetchall()
    return {
        "organization": {"id": org["id"], "name": org["name"], "slug": org["slug"], "createdAt": org["created_at"]}
        if org
        else None,
        "workspaces": [
            {"id": w["id"], "name": w["name"], "description": w["description"], "createdAt": w["created_at"]}
            for w in workspaces
        ],
    }


@app.patch("/api/org")
def update_org(body: dict[str, Any], user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, Any]:
    name = str(body.get("name", "")).strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="Organization name must be at least 2 characters.")
    db().execute("UPDATE organizations SET name = ? WHERE id = ?", (name, user["orgId"]))
    db().commit()
    org = db().execute("SELECT id, name, slug FROM organizations WHERE id = ?", (user["orgId"],)).fetchone()
    return {"organization": dict(org)}


@app.get("/api/org/workspaces")
def list_workspaces(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute("SELECT * FROM workspaces WHERE org_id = ?", (user["orgId"],)).fetchall()
    return {
        "workspaces": [
            {"id": w["id"], "name": w["name"], "description": w["description"], "createdAt": w["created_at"]}
            for w in rows
        ]
    }


@app.post("/api/org/workspaces")
def create_workspace(body: dict[str, Any], user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, Any]:
    name = str(body.get("name", "")).strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="Workspace name is required.")
    ws_id = new_id()
    now = now_iso()
    db().execute(
        "INSERT INTO workspaces (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)",
        (ws_id, user["orgId"], name, str(body.get("description", "")).strip(), now),
    )
    db().commit()
    return {"workspace": {"id": ws_id, "name": name, "description": body.get("description", ""), "createdAt": now}}


@app.get("/api/org/teams")
def list_teams(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute("SELECT * FROM teams WHERE org_id = ? ORDER BY created_at DESC", (user["orgId"],)).fetchall()
    return {"teams": [{"id": r["id"], "name": r["name"], "description": r["description"], "createdAt": r["created_at"]} for r in rows]}


@app.post("/api/org/teams")
def create_team(body: dict[str, Any], user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, Any]:
    name = str(body.get("name", "")).strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="Team name is required.")
    team_id = new_id()
    now = now_iso()
    db().execute(
        "INSERT INTO teams (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)",
        (team_id, user["orgId"], name, str(body.get("description", "")).strip(), now),
    )
    db().commit()
    return {"team": {"id": team_id, "name": name, "description": body.get("description", ""), "createdAt": now}}


@app.delete("/api/org/teams/{team_id}")
def delete_team(team_id: str, user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, bool]:
    db().execute("DELETE FROM teams WHERE id = ? AND org_id = ?", (team_id, user["orgId"]))
    db().commit()
    return {"ok": True}


@app.get("/api/org/members")
def list_members(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute(
        """
        SELECT u.id, u.email, u.full_name, m.role, m.created_at
        FROM org_memberships m
        JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ?
        ORDER BY m.created_at ASC
        """,
        (user["orgId"],),
    ).fetchall()
    return {
        "members": [
            {"userId": r["id"], "email": r["email"], "fullName": r["full_name"], "role": r["role"], "joinedAt": r["created_at"]}
            for r in rows
        ]
    }


@app.patch("/api/org/members/{member_user_id}/role")
def update_member_role(
    member_user_id: str,
    body: dict[str, Any],
    user: dict[str, Any] = Depends(require_role("admin")),
) -> dict[str, bool]:
    role = str(body.get("role", ""))
    if role not in {"viewer", "editor", "admin", "owner"}:
        raise HTTPException(status_code=400, detail="Invalid role.")
    db().execute(
        "UPDATE org_memberships SET role = ? WHERE org_id = ? AND user_id = ?",
        (role, user["orgId"], member_user_id),
    )
    db().commit()
    return {"ok": True}


@app.get("/api/org/invitations")
def list_invitations(user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, Any]:
    rows = db().execute(
        "SELECT id, email, role, created_at, accepted_at FROM invitations WHERE org_id = ? ORDER BY created_at DESC",
        (user["orgId"],),
    ).fetchall()
    return {
        "invitations": [
            {"id": r["id"], "email": r["email"], "role": r["role"], "createdAt": r["created_at"], "acceptedAt": r["accepted_at"]}
            for r in rows
        ]
    }


@app.post("/api/org/invitations")
def create_invitation(body: dict[str, Any], user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, Any]:
    email = str(body.get("email", "")).strip().lower()
    role = str(body.get("role", "editor"))
    if "@" not in email or role not in {"viewer", "editor", "admin"}:
        raise HTTPException(status_code=400, detail="Valid email and role are required.")
    raw_token = secrets.token_urlsafe(24)
    invite_id = new_id()
    now = now_iso()
    db().execute(
        """
        INSERT INTO invitations (id, org_id, email, role, token_hash, invited_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (invite_id, user["orgId"], email, role, hash_token(raw_token), user["id"], now),
    )
    db().commit()
    return {
        "invitation": {"id": invite_id, "email": email, "role": role, "createdAt": now},
        "inviteToken": raw_token,
    }


@app.delete("/api/org/invitations/{invite_id}")
def delete_invitation(invite_id: str, user: dict[str, Any] = Depends(require_role("admin"))) -> dict[str, bool]:
    db().execute("DELETE FROM invitations WHERE id = ? AND org_id = ?", (invite_id, user["orgId"]))
    db().commit()
    return {"ok": True}


@app.get("/api/org/audit-logs")
def get_audit_logs(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute(
        "SELECT id, action, resource_type, resource_id, created_at FROM audit_logs WHERE org_id = ? ORDER BY created_at DESC LIMIT 50",
        (user["orgId"],),
    ).fetchall()
    return {
        "logs": [
            {
                "id": r["id"],
                "action": r["action"],
                "resourceType": r["resource_type"],
                "resourceId": r["resource_id"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]
    }


# ---------------------------------------------------------------------------
# Documents & Indexing
# ---------------------------------------------------------------------------


def _serialize_doc(row: Any) -> dict[str, Any]:
    filename = row["filename"]
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "txt"
    file_type = ext if ext in {"pdf", "docx", "txt"} else "txt"
    raw_text = row["raw_text"] or ""
    version_num = int(row["current_version"] or 1)
    status = "ready" if row["status"] in {"ready", "indexed"} else row["status"]
    return {
        "id": row["id"],
        "userId": row["owner_id"],
        "orgId": row["org_id"],
        "workspaceId": row["workspace_id"],
        "visibility": row["visibility"],
        "sourceType": row["source_type"],
        "sourceRef": None,
        "versionNumber": version_num,
        "docVersionLabel": f"v{version_num}",
        "title": row["title"],
        "filename": filename,
        "fileType": file_type,
        "fileSize": row["size_bytes"],
        "mimeType": row["mime_type"],
        "sha256": hashlib.sha256(raw_text.encode("utf-8")).hexdigest()[:16] if raw_text else "",
        "status": status,
        "errorMessage": row["error_message"],
        "pageCount": max(1, (len(raw_text) // 2500) + 1) if raw_text else 0,
        "charCount": len(raw_text),
        "chunkCount": row["chunk_count"],
        "embeddingModel": settings.embedding_model,
        "isSample": row["source_type"] == "sample",
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _index_document_chunks(doc_id: str, org_id: str, owner_id: str, text: str) -> int:
    conn = db()
    chunks = split_into_chunks(text)
    conn.execute("DELETE FROM document_chunks WHERE document_id = ?", (doc_id,))
    if not chunks:
        return 0
    embeddings = embed_texts([c.content for c in chunks])
    now = now_iso()
    for chunk, vec in zip(chunks, embeddings):
        conn.execute(
            """
            INSERT INTO document_chunks (id, document_id, org_id, owner_id, chunk_index, section_heading, content, embedding_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id(), doc_id, org_id, owner_id, chunk.index, chunk.heading, chunk.content, json.dumps(vec), now),
        )
    conn.commit()
    return len(chunks)


@app.get("/api/documents")
def list_documents(
    search: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if search:
        like = f"%{search.strip()}%"
        rows = db().execute(
            """
            SELECT * FROM documents
            WHERE org_id = ? AND (visibility = 'workspace' OR owner_id = ?)
              AND (title LIKE ? OR filename LIKE ?)
            ORDER BY updated_at DESC
            """,
            (user["orgId"], user["id"], like, like),
        ).fetchall()
    else:
        rows = db().execute(
            """
            SELECT * FROM documents
            WHERE org_id = ? AND (visibility = 'workspace' OR owner_id = ?)
            ORDER BY updated_at DESC
            """,
            (user["orgId"], user["id"]),
        ).fetchall()
    return {"documents": [_serialize_doc(r) for r in rows]}


@app.post("/api/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    visibility: str = Form("workspace"),
    user: dict[str, Any] = Depends(require_role("editor")),
) -> dict[str, Any]:
    data = await file.read()
    safe_name = sanitize_filename(file.filename or "document.txt")
    try:
        ext = validate_file_bytes(safe_name, data)
        text = extract_text(ext, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if not text:
        raise HTTPException(status_code=400, detail="No readable text could be extracted from this file.")

    doc_id = new_id()
    now = now_iso()
    title = safe_name.rsplit(".", 1)[0].replace("_", " ").replace("-", " ").strip() or safe_name
    vis = "private" if visibility == "private" else "workspace"
    conn = db()
    conn.execute(
        """
        INSERT INTO documents (id, org_id, workspace_id, owner_id, title, filename, mime_type, size_bytes, visibility, status, raw_text, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?)
        """,
        (doc_id, user["orgId"], user["workspaceId"], user["id"], title, safe_name, file.content_type or "application/octet-stream", len(data), vis, text, now, now),
    )
    conn.execute(
        "INSERT INTO document_versions (id, document_id, version_number, content_text, summary, created_by, created_at) VALUES (?, ?, 1, ?, 'Initial upload', ?, ?)",
        (new_id(), doc_id, text, user["id"], now),
    )
    conn.commit()

    try:
        count = _index_document_chunks(doc_id, user["orgId"], user["id"], text)
        conn.execute(
            "UPDATE documents SET status = 'ready', chunk_count = ?, error_message = NULL, updated_at = ? WHERE id = ?",
            (count, now_iso(), doc_id),
        )
        conn.commit()
    except Exception as exc:
        conn.execute(
            "UPDATE documents SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
            (str(exc), now_iso(), doc_id),
        )
        conn.commit()
        raise HTTPException(status_code=500, detail=f"Indexing failed: {exc}")

    log_audit(user["orgId"], user["id"], "document.upload", "document", doc_id, {"filename": safe_name})
    row = conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
    return {"document": _serialize_doc(row)}


@app.post("/api/documents/{doc_id}/reindex")
def reindex_document(doc_id: str, user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, Any]:
    conn = db()
    row = conn.execute("SELECT * FROM documents WHERE id = ? AND org_id = ?", (doc_id, user["orgId"])).fetchone()
    if not row or not row["raw_text"]:
        raise HTTPException(status_code=404, detail="Document text is unavailable for reindexing.")
    count = _index_document_chunks(doc_id, user["orgId"], row["owner_id"], row["raw_text"])
    conn.execute(
        "UPDATE documents SET status = 'ready', chunk_count = ?, error_message = NULL, updated_at = ? WHERE id = ?",
        (count, now_iso(), doc_id),
    )
    conn.commit()
    return {"document": _serialize_doc(conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone())}


@app.get("/api/documents/{doc_id}/chunks")
def get_document_chunks(doc_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    doc = db().execute(
        "SELECT id FROM documents WHERE id = ? AND org_id = ? AND (visibility = 'workspace' OR owner_id = ?)",
        (doc_id, user["orgId"], user["id"]),
    ).fetchone()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    rows = db().execute(
        "SELECT id, chunk_index, section_heading, content FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC",
        (doc_id,),
    ).fetchall()
    return {
        "chunks": [
            {"id": r["id"], "chunkIndex": r["chunk_index"], "sectionHeading": r["section_heading"], "content": r["content"]}
            for r in rows
        ]
    }


@app.get("/api/documents/{doc_id}/versions")
def get_document_versions(doc_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute(
        """
        SELECT v.id, v.version_number, v.summary, v.created_at
        FROM document_versions v
        JOIN documents d ON d.id = v.document_id
        WHERE v.document_id = ? AND d.org_id = ?
        ORDER BY v.version_number DESC
        """,
        (doc_id, user["orgId"]),
    ).fetchall()
    return {
        "versions": [
            {"id": r["id"], "versionNumber": r["version_number"], "summary": r["summary"], "createdAt": r["created_at"]}
            for r in rows
        ]
    }


@app.patch("/api/documents/{doc_id}/visibility")
def update_visibility(doc_id: str, body: dict[str, Any], user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, Any]:
    vis = "private" if body.get("visibility") == "private" else "workspace"
    db().execute("UPDATE documents SET visibility = ?, updated_at = ? WHERE id = ? AND org_id = ?", (vis, now_iso(), doc_id, user["orgId"]))
    db().commit()
    row = db().execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"document": _serialize_doc(row)}


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: str, user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, bool]:
    conn = db()
    row = conn.execute("SELECT id FROM documents WHERE id = ? AND org_id = ?", (doc_id, user["orgId"])).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found.")
    conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
    conn.commit()
    log_audit(user["orgId"], user["id"], "document.delete", "document", doc_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Chat & Hybrid RAG Engine
# ---------------------------------------------------------------------------


@app.get("/api/chat/sessions")
def list_sessions(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute(
        """
        SELECT s.*, COUNT(m.id) AS message_count
        FROM chat_sessions s
        LEFT JOIN chat_messages m ON m.session_id = s.id
        WHERE s.org_id = ? AND s.user_id = ?
        GROUP BY s.id
        ORDER BY s.updated_at DESC
        """,
        (user["orgId"], user["id"]),
    ).fetchall()
    return {
        "sessions": [
            {
                "id": r["id"],
                "title": r["title"],
                "documentScopeId": None,
                "messageCount": r["message_count"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]
    }


@app.post("/api/chat/sessions")
def create_session(body: dict[str, Any] | None = None, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    sid = new_id()
    now = now_iso()
    title = str((body or {}).get("title", "New Investigation")).strip()[:80] or "New Investigation"
    db().execute(
        "INSERT INTO chat_sessions (id, org_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        (sid, user["orgId"], user["id"], title, now, now),
    )
    db().commit()
    return {"session": {"id": sid, "title": title, "documentScopeId": None, "messageCount": 0, "createdAt": now, "updatedAt": now}}


@app.post("/api/chat/sessions/{session_id}/clear")
def clear_session(session_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    conn = db()
    owned = conn.execute(
        "SELECT id FROM chat_sessions WHERE id = ? AND user_id = ? AND org_id = ?",
        (session_id, user["id"], user["orgId"]),
    ).fetchone()
    if not owned:
        raise HTTPException(status_code=404, detail="Session not found.")
    conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))
    conn.commit()
    return {"ok": True}


@app.delete("/api/chat/sessions/{session_id}")
def delete_session(session_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    db().execute("DELETE FROM chat_sessions WHERE id = ? AND user_id = ? AND org_id = ?", (session_id, user["id"], user["orgId"]))
    db().commit()
    return {"ok": True}


@app.get("/api/chat/sessions/{session_id}/messages")
def get_messages(session_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute(
        """
        SELECT m.*
        FROM chat_messages m
        JOIN chat_sessions s ON s.id = m.session_id
        WHERE m.session_id = ? AND s.user_id = ? AND s.org_id = ?
        ORDER BY m.created_at ASC
        """,
        (session_id, user["id"], user["orgId"]),
    ).fetchall()
    return {
        "messages": [
            {
                "id": r["id"],
                "sessionId": r["session_id"],
                "role": r["role"],
                "content": r["content"],
                "citations": json.loads(r["citations_json"] or "[]"),
                "relatedEntities": json.loads(r["related_entities_json"] or "[]"),
                "grounded": bool(r["grounded"]),
                "uncertaintyWarning": r["uncertainty_warning"],
                "retrievalMs": r["retrieval_ms"],
                "generationMs": r["generation_ms"],
                "totalMs": r["total_ms"],
                "model": r["model"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]
    }


def _retrieve_relevant_chunks(org_id: str, user_id: str, question: str, scope_doc_id: str | None = None) -> list[dict[str, Any]]:
    query_vec = embed_texts([question])[0]
    sql = """
        SELECT c.id, c.document_id, c.chunk_index, c.section_heading, c.content, c.embedding_json,
               d.title AS document_title, d.filename, d.source_type, d.current_version
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE c.org_id = ? AND d.status IN ('ready', 'indexed') AND (d.visibility = 'workspace' OR d.owner_id = ?)
    """
    params: list[Any] = [org_id, user_id]
    if scope_doc_id:
        sql += " AND d.id = ?"
        params.append(scope_doc_id)

    scored: list[dict[str, Any]] = []
    for row in db().execute(sql, params).fetchall():
        vec = json.loads(row["embedding_json"] or "[]")
        sem = cosine_similarity(query_vec, vec)
        lex = lexical_overlap(question, row["content"])
        score = 0.78 * sem + 0.22 * lex
        if score >= settings.rag_min_score:
            fname = row["filename"] or "document.txt"
            ftype = fname.rsplit(".", 1)[-1].lower() if "." in fname else "txt"
            vnum = int(row["current_version"] or 1)
            scored.append(
                {
                    "chunkId": row["id"],
                    "documentId": row["document_id"],
                    "documentTitle": row["document_title"],
                    "filename": fname,
                    "fileType": ftype,
                    "sourceType": row["source_type"],
                    "versionNumber": vnum,
                    "docVersionLabel": f"v{vnum}",
                    "pageNumber": 1,
                    "chunkIndex": row["chunk_index"],
                    "sectionHeading": row["section_heading"],
                    "sectionTitle": row["section_heading"] or None,
                    "content": row["content"],
                    "score": round(score, 4),
                    "vectorScore": round(sem, 4),
                    "lexicalScore": round(lex, 4),
                }
            )
    scored.sort(key=lambda item: item["score"], reverse=True)
    return scored[: settings.rag_top_k]


@app.post("/api/chat/ask")
def ask_question(body: dict[str, Any], user: dict[str, Any] = Depends(get_current_user)):
    question = str(body.get("question", "")).strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    conn = db()
    session_id = body.get("sessionId")
    if not session_id:
        session_id = new_id()
        now = now_iso()
        conn.execute(
            "INSERT INTO chat_sessions (id, org_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (session_id, user["orgId"], user["id"], question[:60], now, now),
        )
        conn.commit()

    start_total = time.time()
    t_ret = time.time()
    sources = _retrieve_relevant_chunks(user["orgId"], user["id"], question, body.get("documentScopeId"))
    retrieval_ms = int((time.time() - t_ret) * 1000)

    t_gen = time.time()
    if sources:
        answer = generate_grounded_answer(question, sources)
        cited_nums = extract_citations(answer)
        grounded = True
        refused = False
    else:
        answer = "The workspace knowledge base does not contain enough information to answer this question."
        cited_nums = set()
        grounded = False
        refused = True
    generation_ms = int((time.time() - t_gen) * 1000)
    total_ms = int((time.time() - start_total) * 1000)

    citations = [
        {
            "citationNumber": idx + 1,
            "documentId": src["documentId"],
            "documentTitle": src["documentTitle"],
            "filename": src["filename"],
            "fileType": src["fileType"],
            "sourceType": src["sourceType"],
            "versionNumber": src["versionNumber"],
            "docVersionLabel": src["docVersionLabel"],
            "pageNumber": src["pageNumber"],
            "chunkId": src["chunkId"],
            "chunkIndex": src["chunkIndex"],
            "sectionTitle": src["sectionTitle"],
            "excerpt": src["content"][:320],
            "score": src["score"],
            "vectorScore": src["vectorScore"],
            "lexicalScore": src["lexicalScore"],
            "citedInAnswer": (idx + 1) in cited_nums,
        }
        for idx, src in enumerate(sources)
    ]

    now = now_iso()
    conn.execute(
        "INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)",
        (new_id(), session_id, question, now),
    )
    conn.execute(
        """
        INSERT INTO chat_messages (id, session_id, role, content, citations_json, grounded, retrieval_ms, generation_ms, total_ms, model, created_at)
        VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (new_id(), session_id, answer, json.dumps(citations), int(grounded), retrieval_ms, generation_ms, total_ms, settings.llm_model, now),
    )
    conn.execute("UPDATE chat_sessions SET updated_at = ? WHERE id = ?", (now, session_id))
    conn.commit()

    payload = {
        "sessionId": session_id,
        "answer": answer,
        "citations": citations,
        "relatedEntities": [],
        "grounded": grounded,
        "refused": refused,
        "retrievalMs": retrieval_ms,
        "generationMs": generation_ms,
        "totalMs": total_ms,
        "model": settings.llm_model,
    }

    if body.get("stream"):
        def event_stream():
            yield f"data: {json.dumps({'type': 'session', 'sessionId': session_id})}\n\n"
            yield f"data: {json.dumps({'type': 'delta', 'text': answer})}\n\n"
            yield f"data: {json.dumps({'type': 'done', **payload})}\n\n"

        return StreamingResponse(event_stream(), media_type="text/event-stream")

    return payload


# ---------------------------------------------------------------------------
# Dashboard Overview
# ---------------------------------------------------------------------------


@app.get("/api/dashboard/overview")
def dashboard_overview(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    conn = db()
    org_id = user["orgId"]
    doc_rows = conn.execute("SELECT * FROM documents WHERE org_id = ? ORDER BY updated_at DESC", (org_id,)).fetchall()
    total_docs = len(doc_rows)
    ready_docs = sum(1 for r in doc_rows if r["status"] in {"ready", "indexed"})
    processing_docs = sum(1 for r in doc_rows if r["status"] == "processing")
    failed_docs = sum(1 for r in doc_rows if r["status"] == "failed")
    total_chunks = sum(int(r["chunk_count"] or 0) for r in doc_rows)
    total_bytes = sum(int(r["size_bytes"] or 0) for r in doc_rows)
    total_pages = sum(max(1, (len(r["raw_text"] or "") // 2500) + 1) if r["raw_text"] else 0 for r in doc_rows)

    session_count = conn.execute("SELECT COUNT(*) FROM chat_sessions WHERE org_id = ?", (org_id,)).fetchone()[0]
    msg_stats = conn.execute(
        """
        SELECT COUNT(*) AS cnt, AVG(CASE WHEN grounded = 1 THEN 100.0 ELSE 0.0 END) AS gr,
               AVG(total_ms) AS avg_lat, AVG(retrieval_ms) AS avg_ret
        FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
        WHERE s.org_id = ? AND m.role = 'assistant'
        """,
        (org_id,),
    ).fetchone()
    node_count = conn.execute("SELECT COUNT(*) FROM graph_nodes WHERE org_id = ?", (org_id,)).fetchone()[0]
    edge_count = conn.execute("SELECT COUNT(*) FROM graph_edges WHERE org_id = ?", (org_id,)).fetchone()[0]
    memory_count = conn.execute("SELECT COUNT(*) FROM memory_records WHERE org_id = ?", (org_id,)).fetchone()[0]
    workflow_count = conn.execute("SELECT COUNT(*) FROM workflow_runs WHERE org_id = ?", (org_id,)).fetchone()[0]

    by_type: dict[str, dict[str, int]] = {}
    for r in doc_rows:
        ft = r["filename"].rsplit(".", 1)[-1].lower() if "." in r["filename"] else "txt"
        slot = by_type.setdefault(ft, {"count": 0, "chunks": 0})
        slot["count"] += 1
        slot["chunks"] += int(r["chunk_count"] or 0)

    top_docs = [
        {
            "id": r["id"],
            "title": r["title"],
            "fileType": r["filename"].rsplit(".", 1)[-1].lower() if "." in r["filename"] else "txt",
            "sourceType": r["source_type"],
            "docVersionLabel": f"v{int(r['current_version'] or 1)}",
            "versionNumber": int(r["current_version"] or 1),
            "chunkCount": int(r["chunk_count"] or 0),
            "pageCount": max(1, (len(r["raw_text"] or "") // 2500) + 1) if r["raw_text"] else 0,
            "status": "ready" if r["status"] in {"ready", "indexed"} else r["status"],
            "visibility": r["visibility"],
            "updatedAt": r["updated_at"],
        }
        for r in doc_rows[:6]
    ]

    recent_inv = [
        {"id": r["id"], "title": r["title"], "updatedAt": r["updated_at"], "messageCount": r["message_count"]}
        for r in conn.execute(
            """
            SELECT s.id, s.title, s.updated_at, COUNT(m.id) AS message_count
            FROM chat_sessions s LEFT JOIN chat_messages m ON m.session_id = s.id
            WHERE s.org_id = ? GROUP BY s.id ORDER BY s.updated_at DESC LIMIT 5
            """,
            (org_id,),
        ).fetchall()
    ]
    recent_wf = [
        {"id": r["id"], "title": r["title"], "templateName": r["template_name"], "status": r["status"], "updatedAt": r["updated_at"]}
        for r in conn.execute(
            "SELECT id, title, template_name, status, updated_at FROM workflow_runs WHERE org_id = ? ORDER BY updated_at DESC LIMIT 5",
            (org_id,),
        ).fetchall()
    ]

    today = datetime.now(timezone.utc).date()
    query_series = []
    for offset in range(6, -1, -1):
        day = today - timedelta(days=offset)
        day_str = day.isoformat()
        cnt = conn.execute(
            """
            SELECT COUNT(*) FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
            WHERE s.org_id = ? AND m.role = 'user' AND substr(m.created_at, 1, 10) = ?
            """,
            (org_id, day_str),
        ).fetchone()[0]
        query_series.append({"day": day_str, "label": day.strftime("%a"), "count": cnt})

    recent_logs = [
        {
            "id": r["id"],
            "action": r["action"],
            "resourceType": r["resource_type"],
            "resourceId": r["resource_id"],
            "summary": f"{r['action']} on {r['resource_type']}",
            "createdAt": r["created_at"],
        }
        for r in conn.execute(
            "SELECT id, action, resource_type, resource_id, created_at FROM audit_logs WHERE org_id = ? ORDER BY created_at DESC LIMIT 8",
            (org_id,),
        ).fetchall()
    ]

    return {
        "metrics": {
            "totalDocuments": total_docs,
            "readyDocuments": ready_docs,
            "processingDocuments": processing_docs,
            "failedDocuments": failed_docs,
            "totalChunks": total_chunks,
            "totalPages": total_pages,
            "totalBytes": total_bytes,
            "totalEntities": node_count,
            "totalRelationships": edge_count,
            "totalDecisions": memory_count,
            "totalWorkflowRuns": workflow_count,
            "totalSessions": session_count,
            "totalQueries": int(msg_stats["cnt"] or 0),
            "groundedRate": round(float(msg_stats["gr"]), 1) if msg_stats["cnt"] else None,
            "avgLatencyMs": int(msg_stats["avg_lat"] or 0),
            "avgRetrievalMs": int(msg_stats["avg_ret"] or 0),
        },
        "docsByType": [{"fileType": k, **v} for k, v in by_type.items()],
        "topDocs": top_docs,
        "recentInvestigations": recent_inv,
        "recentWorkflows": recent_wf,
        "querySeries": query_series,
        "recentActivity": recent_logs,
    }


# ---------------------------------------------------------------------------
# Knowledge Graph Intelligence
# ---------------------------------------------------------------------------


@app.get("/api/intelligence/graph")
def get_graph(
    entityType: str | None = Query(default=None),
    relationType: str | None = Query(default=None),
    documentId: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    conn = db()
    sql = "SELECT * FROM graph_edges WHERE org_id = ?"
    params: list[Any] = [user["orgId"]]
    if relationType:
        sql += " AND relation_type = ?"
        params.append(relationType)
    if documentId:
        sql += " AND document_id = ?"
        params.append(documentId)
    edge_rows = conn.execute(sql, params).fetchall()

    node_rows = conn.execute("SELECT * FROM graph_nodes WHERE org_id = ?", (user["orgId"],)).fetchall()
    node_map = {r["id"]: r for r in node_rows}

    in_deg: Counter[str] = Counter()
    out_deg: Counter[str] = Counter()
    doc_sets: dict[str, set[str]] = {}
    edge_counts_by_type: Counter[str] = Counter()

    edges = []
    for e in edge_rows:
        in_deg[e["target_id"]] += 1
        out_deg[e["source_id"]] += 1
        edge_counts_by_type[e["relation_type"]] += 1
        if e["document_id"]:
            doc_sets.setdefault(e["source_id"], set()).add(e["document_id"])
            doc_sets.setdefault(e["target_id"], set()).add(e["document_id"])
        edges.append(
            {
                "id": e["id"],
                "sourceId": e["source_id"],
                "targetId": e["target_id"],
                "relationType": e["relation_type"],
                "evidenceExcerpt": e["evidence_excerpt"],
                "confidence": e["confidence"],
                "documentId": e["document_id"],
            }
        )

    node_counts_by_type: Counter[str] = Counter()
    nodes = []
    for r in node_rows:
        node_counts_by_type[r["entity_type"]] += 1
        if entityType and r["entity_type"] != entityType:
            continue
        docs_for_node = sorted(doc_sets.get(r["id"], set()))
        nodes.append(
            {
                "id": r["id"],
                "name": r["name"],
                "entityType": r["entity_type"],
                "description": r["description"],
                "degree": in_deg[r["id"]] + out_deg[r["id"]],
                "inDegree": in_deg[r["id"]],
                "outDegree": out_deg[r["id"]],
                "documentIds": docs_for_node,
                "documentCount": len(docs_for_node),
            }
        )

    return {
        "nodes": nodes,
        "edges": edges,
        "nodeCountsByType": dict(node_counts_by_type),
        "edgeCountsByType": dict(edge_counts_by_type),
    }


def _extract_graph_for_doc(doc_row: Any, org_id: str) -> tuple[int, int]:
    text = (doc_row["raw_text"] or "")[:14000]
    if not text:
        return 0, 0
    schema_prompt = (
        "Extract up to 24 key entities (person, project, team, technology, api, service, database, dependency, decision, requirement, incident, task) "
        "and up to 32 evidence-backed relationships (depends_on, developed_by, maintained_by, replaced_by, related_to, implements, uses, conflicts_with, supersedes). "
        "Return JSON: {\"entities\":[{\"name\",\"entityType\",\"description\"}],\"edges\":[{\"source\",\"target\",\"relationType\",\"evidenceExcerpt\",\"confidence\"}]}."
    )
    data = generate_json(schema_prompt, text)
    conn = db()
    now = now_iso()
    name_to_id: dict[str, str] = {}
    node_added = 0
    edge_added = 0

    for ent in data.get("entities", []):
        name = str(ent.get("name", "")).strip()
        etype = str(ent.get("entityType", "technology")).strip()
        if not name:
            continue
        norm = name.lower()
        existing = conn.execute(
            "SELECT id FROM graph_nodes WHERE org_id = ? AND normalized_name = ? AND entity_type = ?",
            (org_id, norm, etype),
        ).fetchone()
        if existing:
            name_to_id[norm] = existing["id"]
        else:
            nid = new_id()
            conn.execute(
                "INSERT INTO graph_nodes (id, org_id, name, normalized_name, entity_type, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (nid, org_id, name, norm, etype, str(ent.get("description", "")), now),
            )
            name_to_id[norm] = nid
            node_added += 1

    text_lower = text.lower()
    for edge in data.get("edges", []):
        src = str(edge.get("source", "")).strip().lower()
        tgt = str(edge.get("target", "")).strip().lower()
        excerpt = str(edge.get("evidenceExcerpt", "")).strip()
        if src not in name_to_id or tgt not in name_to_id or src == tgt:
            continue
        if excerpt and excerpt.lower() not in text_lower:
            continue
        conn.execute(
            """
            INSERT INTO graph_edges (id, org_id, source_id, target_id, relation_type, evidence_excerpt, confidence, document_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id(), org_id, name_to_id[src], name_to_id[tgt], str(edge.get("relationType", "related_to")), excerpt, float(edge.get("confidence", 0.8)), doc_row["id"], now),
        )
        edge_added += 1

    conn.commit()
    return node_added, edge_added


@app.post("/api/intelligence/graph/extract-all")
def extract_all_graphs(user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, Any]:
    docs = db().execute("SELECT * FROM documents WHERE org_id = ? AND status IN ('ready', 'indexed')", (user["orgId"],)).fetchall()
    total_nodes = 0
    total_edges = 0
    for d in docs:
        n, e = _extract_graph_for_doc(d, user["orgId"])
        total_nodes += n
        total_edges += e
    return {"processedDocuments": len(docs), "nodesAdded": total_nodes, "edgesAdded": total_edges}


# ---------------------------------------------------------------------------
# Project Memory & Workflows
# ---------------------------------------------------------------------------


@app.get("/api/intelligence/memory")
def list_memory(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute("SELECT * FROM memory_records WHERE org_id = ? ORDER BY updated_at DESC", (user["orgId"],)).fetchall()
    return {
        "records": [
            {
                "id": r["id"],
                "memoryType": r["memory_type"],
                "title": r["title"],
                "summary": r["summary"],
                "rationale": r["rationale"],
                "alternatives": json.loads(r["alternatives_json"] or "[]"),
                "status": r["status"],
                "sourceDocumentId": r["source_document_id"],
                "sourceExcerpt": r["source_excerpt"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]
    }


@app.post("/api/intelligence/memory")
def create_memory(body: dict[str, Any], user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, Any]:
    mid = new_id()
    now = now_iso()
    db().execute(
        """
        INSERT INTO memory_records (id, org_id, memory_type, title, summary, rationale, alternatives_json, status, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
        """,
        (mid, user["orgId"], body.get("memoryType", "decision"), body.get("title", ""), body.get("summary", ""), body.get("rationale", ""), json.dumps(body.get("alternatives", [])), user["id"], now, now),
    )
    db().commit()
    return {"record": {"id": mid, **body, "status": "active", "createdAt": now, "updatedAt": now}}


@app.delete("/api/intelligence/memory/{record_id}")
def delete_memory(record_id: str, user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, bool]:
    db().execute("DELETE FROM memory_records WHERE id = ? AND org_id = ?", (record_id, user["orgId"]))
    db().commit()
    return {"ok": True}


@app.get("/api/intelligence/workflows/templates")
def get_workflow_templates(_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"templates": WORKFLOW_TEMPLATES}


@app.get("/api/intelligence/workflows/runs")
def list_workflow_runs(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    rows = db().execute("SELECT * FROM workflow_runs WHERE org_id = ? ORDER BY updated_at DESC", (user["orgId"],)).fetchall()
    return {
        "runs": [
            {
                "id": r["id"],
                "templateId": r["template_id"],
                "templateName": r["template_name"],
                "title": r["title"],
                "content": r["content"],
                "citations": json.loads(r["citations_json"] or "[]"),
                "status": r["status"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]
    }


@app.post("/api/intelligence/workflows/run")
def run_workflow(body: dict[str, Any], user: dict[str, Any] = Depends(require_role("editor"))) -> dict[str, Any]:
    tid = body.get("templateId")
    template = next((t for t in WORKFLOW_TEMPLATES if t["id"] == tid), WORKFLOW_TEMPLATES[0])
    prompt = str(body.get("customPrompt") or template["prompt"])
    sources = _retrieve_relevant_chunks(user["orgId"], user["id"], prompt)
    content = generate_grounded_answer(prompt, sources) if sources else "No indexed documents available yet."
    rid = new_id()
    now = now_iso()
    db().execute(
        """
        INSERT INTO workflow_runs (id, org_id, template_id, template_name, title, content, citations_json, status, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)
        """,
        (rid, user["orgId"], template["id"], template["name"], str(body.get("title") or template["name"]), content, json.dumps(sources), user["id"], now, now),
    )
    db().commit()
    return {
        "run": {
            "id": rid,
            "templateId": template["id"],
            "templateName": template["name"],
            "title": str(body.get("title") or template["name"]),
            "content": content,
            "citations": sources,
            "status": "draft",
            "createdAt": now,
            "updatedAt": now,
        }
    }


# ---------------------------------------------------------------------------
# Optional Static Frontend Serving (when built frontend exists at ../dist)
# ---------------------------------------------------------------------------

DIST_DIR = Path(__file__).resolve().parents[2] / "dist"
if DIST_DIR.exists():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        candidate = DIST_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(DIST_DIR / "index.html"))
