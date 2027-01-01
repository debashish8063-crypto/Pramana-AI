import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  hashPassword,
  normalizeRole,
  requireAuth,
  signJwt,
  verifyPassword,
  type AuthenticatedRequest,
} from "../auth.ts";
import { ensureUserOrgWorkspace, getDb, logActivity } from "../db.ts";
import { createRateLimiter } from "../rateLimit.ts";

const router = Router();

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: "Too many authentication attempts. Please wait a minute and try again.",
});

const registerSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(180),
  fullName: z.string().trim().min(2, "Name must be at least 2 characters.").max(120),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password is too long."),
  organizationName: z.string().trim().min(2).max(120).optional(),
  inviteToken: z.string().trim().min(8).max(128).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(180),
  password: z.string().min(1, "Password is required.").max(128),
});

router.post("/register", authLimiter, (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid registration details." });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();

  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email) as
    | { id: string }
    | undefined;
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }

  const userId = crypto.randomUUID();
  const passwordHash = hashPassword(parsed.data.password);
  const now = new Date().toISOString();

  let assignedOrgId: string | null = null;
  let assignedWorkspaceId: string | null = null;
  let assignedRole = "owner";
  let inviteRow: any = null;

  if (parsed.data.inviteToken) {
    const tokenHash = crypto.createHash("sha256").update(parsed.data.inviteToken).digest("hex");
    inviteRow = db
      .prepare(
        `SELECT * FROM org_invitations
         WHERE token_hash = ? AND email = ? AND status = 'pending' AND expires_at > ?`
      )
      .get(tokenHash, email, now) as any;

    if (!inviteRow) {
      res.status(400).json({ error: "Invitation token is invalid, expired, or does not match this email." });
      return;
    }

    assignedOrgId = inviteRow.org_id;
    assignedRole = normalizeRole(inviteRow.role);
    const ws = db
      .prepare("SELECT id FROM workspaces WHERE org_id = ? ORDER BY created_at ASC LIMIT 1")
      .get(assignedOrgId) as { id: string } | undefined;
    assignedWorkspaceId = ws?.id || null;
  }

  db.prepare(`
    INSERT INTO users (id, email, full_name, password_hash, role, org_id, default_workspace_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, email, parsed.data.fullName, passwordHash, assignedRole, assignedOrgId, assignedWorkspaceId, now);

  let orgId = assignedOrgId;
  let workspaceId = assignedWorkspaceId;

  if (inviteRow && orgId) {
    db.prepare(`
      INSERT OR IGNORE INTO org_memberships (id, org_id, user_id, role, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), orgId, userId, assignedRole, now);
    db.prepare("UPDATE org_invitations SET status = 'accepted' WHERE id = ?").run(inviteRow.id);
    if (!workspaceId) {
      const created = ensureUserOrgWorkspace(db, userId, parsed.data.fullName, email);
      workspaceId = created.workspaceId;
    }
  } else {
    const created = ensureUserOrgWorkspace(db, userId, parsed.data.fullName, email);
    orgId = created.orgId;
    workspaceId = created.workspaceId;
    if (parsed.data.organizationName) {
      db.prepare("UPDATE organizations SET name = ? WHERE id = ?").run(parsed.data.organizationName, orgId);
    }
  }

  const orgRow = db.prepare("SELECT name FROM organizations WHERE id = ?").get(orgId!) as
    | { name: string }
    | undefined;

  logActivity(db, userId, "user_registered", "user", userId, `Created account for ${email}`, orgId);

  const user = {
    id: userId,
    email,
    fullName: parsed.data.fullName,
    role: normalizeRole(assignedRole),
    orgId: orgId!,
    workspaceId: workspaceId!,
    orgName: orgRow?.name || "Organization",
  };
  const { token, expiresAt } = signJwt(user);

  res.status(201).json({ user, token, expiresAt });
});

router.post("/login", authLimiter, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid login credentials." });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();

  const row = db
    .prepare(
      "SELECT id, email, full_name, password_hash, role, org_id, default_workspace_id FROM users WHERE email = ?"
    )
    .get(email) as
    | {
        id: string;
        email: string;
        full_name: string;
        password_hash: string;
        role: string;
        org_id: string | null;
        default_workspace_id: string | null;
      }
    | undefined;

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  const ensured =
    row.org_id && row.default_workspace_id
      ? { orgId: row.org_id, workspaceId: row.default_workspace_id }
      : ensureUserOrgWorkspace(db, row.id, row.full_name, row.email);

  const membership = db
    .prepare("SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?")
    .get(ensured.orgId, row.id) as { role: string } | undefined;
  const orgRow = db.prepare("SELECT name FROM organizations WHERE id = ?").get(ensured.orgId) as
    | { name: string }
    | undefined;

  const user = {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: normalizeRole(membership?.role || row.role),
    orgId: ensured.orgId,
    workspaceId: ensured.workspaceId,
    orgName: orgRow?.name || "Organization",
  };
  const { token, expiresAt } = signJwt(user);

  logActivity(db, user.id, "user_login", "user", user.id, `Signed in as ${user.email}`, user.orgId);
  res.json({ user, token, expiresAt });
});

router.post("/logout", requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.user) {
    const db = getDb();
    logActivity(db, req.user.id, "user_logout", "user", req.user.id, "Signed out of workspace", req.user.orgId);
  }
  res.json({ ok: true });
});

router.get("/me", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

export default router;
