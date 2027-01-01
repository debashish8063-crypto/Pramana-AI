import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { config } from "./config.ts";
import { ensureUserOrgWorkspace, getDb } from "./db.ts";

export type OrgRole = "owner" | "admin" | "editor" | "viewer";

const ROLE_RANK: Record<OrgRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: OrgRole;
  orgId: string;
  workspaceId: string;
  orgName: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: string;
  orgId?: string;
  iat: number;
  exp: number;
}

export function normalizeRole(raw: string | null | undefined): OrgRole {
  if (raw === "owner" || raw === "admin" || raw === "editor" || raw === "viewer") return raw;
  return "editor";
}

export function hasMinRole(userRole: OrgRole, required: OrgRole): boolean {
  return (ROLE_RANK[userRole] || 0) >= (ROLE_RANK[required] || 99);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, originalHex] = parts;
  if (!salt || !originalHex) return false;

  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

export function signJwt(user: Pick<AuthUser, "id" | "email" | "fullName" | "role"> & { orgId?: string }): {
  token: string;
  expiresAt: number;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + config.jwtExpiresInSeconds;
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.fullName,
      role: user.role,
      orgId: user.orgId,
      iat: nowSec,
      exp,
    } satisfies JwtPayload)
  );
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", config.jwtSecret).update(data).digest();
  return {
    token: `${data}.${base64UrlEncode(sig)}`,
    expiresAt: exp * 1000,
  };
}

export function verifyJwt(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64).toString("utf8"));
    if (header.alg !== "HS256" || header.typ !== "JWT") return null;

    const data = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto.createHmac("sha256", config.jwtSecret).update(data).digest();
    const providedSig = base64UrlDecode(sigB64);

    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString("utf8")) as JwtPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.exp || payload.exp < nowSec) return null;

    return payload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Authentication required. Please sign in." });
    return;
  }

  const payload = verifyJwt(token);
  if (!payload) {
    res.status(401).json({ error: "Session expired or invalid token. Please sign in again." });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, email, full_name, role, org_id, default_workspace_id FROM users WHERE id = ?"
    )
    .get(payload.sub) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: string;
        org_id: string | null;
        default_workspace_id: string | null;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: "Account not found. Please sign in again." });
    return;
  }

  const ensured =
    row.org_id && row.default_workspace_id
      ? { orgId: row.org_id, workspaceId: row.default_workspace_id }
      : ensureUserOrgWorkspace(db, row.id, row.full_name, row.email);

  const membership = db
    .prepare("SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?")
    .get(ensured.orgId, row.id) as { role: string } | undefined;

  const orgRow = db
    .prepare("SELECT name FROM organizations WHERE id = ?")
    .get(ensured.orgId) as { name: string } | undefined;

  req.user = {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: normalizeRole(membership?.role || row.role),
    orgId: ensured.orgId,
    workspaceId: ensured.workspaceId,
    orgName: orgRow?.name || "Organization",
  };
  next();
}

export function requireRole(minRole: OrgRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    if (!hasMinRole(req.user.role, minRole)) {
      res.status(403).json({
        error: `This action requires ${minRole} permissions or higher. Your role is ${req.user.role}.`,
      });
      return;
    }
    next();
  };
}
