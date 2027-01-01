"""Authentication, password hashing, JWT tokens, and RBAC dependencies."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
from typing import Any

import jwt
from fastapi import Depends, HTTPException, Request

from .config import settings
from .db import db

ROLE_RANK = {"viewer": 1, "editor": 2, "admin": 3, "owner": 4}
_SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._ -]+")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_hex, expected_hex = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(expected_hex)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def sign_jwt(user_id: str, email: str, org_id: str, role: str) -> tuple[str, int]:
    now = int(time.time())
    expires_at = now + settings.jwt_expires_seconds
    payload = {
        "sub": user_id,
        "email": email,
        "orgId": org_id,
        "role": role,
        "iat": now,
        "exp": expires_at,
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm="HS256")
    return token, expires_at * 1000


def sanitize_filename(raw_name: str) -> str:
    base = raw_name.replace("\\", "/").split("/")[-1].strip() or "document.txt"
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip(". ")
    return cleaned[:160] or "document.txt"


def serialize_user(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "email": row["email"],
        "fullName": row["full_name"],
        "orgId": row["org_id"],
        "orgName": row["org_name"],
        "role": row["role"],
        "defaultWorkspaceId": row["default_workspace_id"],
    }


def get_current_user(request: Request) -> dict[str, Any]:
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required.")
    token = auth_header[7:].strip()
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")

    user_id = payload.get("sub")
    row = db().execute(
        """
        SELECT u.id, u.email, u.full_name, u.org_id, u.default_workspace_id,
               o.name AS org_name, COALESCE(m.role, 'editor') AS role
        FROM users u
        LEFT JOIN organizations o ON o.id = u.org_id
        LEFT JOIN org_memberships m ON m.org_id = u.org_id AND m.user_id = u.id
        WHERE u.id = ?
        """,
        (user_id,),
    ).fetchone()

    if not row:
        raise HTTPException(status_code=401, detail="User account no longer exists.")

    return serialize_user(row)


def require_role(min_role: str):
    required = ROLE_RANK.get(min_role, 99)

    def _dependency(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        actual = ROLE_RANK.get(user["role"], 0)
        if actual < required:
            raise HTTPException(
                status_code=403,
                detail=f"This action requires '{min_role}' permissions or higher.",
            )
        return user

    return _dependency
