import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { hasMinRole, normalizeRole, requireAuth, requireRole, type AuthenticatedRequest } from "../auth.ts";
import { getDb, logActivity } from "../db.ts";

const router = Router();
router.use(requireAuth);

const updateOrgSchema = z.object({
  name: z.string().trim().min(2).max(100),
});

const workspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional(),
});

const teamSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional(),
});

const inviteSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  role: z.enum(["admin", "editor", "viewer"]),
});

const updateRoleSchema = z.object({
  role: z.enum(["admin", "editor", "viewer"]),
  teamId: z.string().uuid().nullable().optional(),
});

router.get("/", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const org = db
    .prepare("SELECT id, name, slug, created_at FROM organizations WHERE id = ?")
    .get(req.user!.orgId) as any;

  const memberCount = db
    .prepare("SELECT COUNT(*) AS count FROM org_memberships WHERE org_id = ?")
    .get(req.user!.orgId) as { count: number };

  const workspaceCount = db
    .prepare("SELECT COUNT(*) AS count FROM workspaces WHERE org_id = ?")
    .get(req.user!.orgId) as { count: number };

  const teamCount = db
    .prepare("SELECT COUNT(*) AS count FROM teams WHERE org_id = ?")
    .get(req.user!.orgId) as { count: number };

  res.json({
    organization: {
      id: org?.id || req.user!.orgId,
      name: org?.name || req.user!.orgName,
      slug: org?.slug || "",
      createdAt: org?.created_at || "",
      memberCount: Number(memberCount.count || 0),
      workspaceCount: Number(workspaceCount.count || 0),
      teamCount: Number(teamCount.count || 0),
    },
    currentUserRole: req.user!.role,
  });
});

router.patch("/", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const parsed = updateOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid organization name." });
    return;
  }

  const db = getDb();
  db.prepare("UPDATE organizations SET name = ? WHERE id = ?").run(parsed.data.name, req.user!.orgId);
  logActivity(
    db,
    req.user!.id,
    "org_updated",
    "organization",
    req.user!.orgId,
    `Renamed organization to "${parsed.data.name}"`,
    req.user!.orgId
  );

  const updated = db
    .prepare("SELECT id, name, slug, created_at FROM organizations WHERE id = ?")
    .get(req.user!.orgId) as any;
  res.json({
    organization: {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      createdAt: updated.created_at,
    },
  });
});

router.get("/workspaces", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, name, description, created_at FROM workspaces WHERE org_id = ? ORDER BY created_at ASC")
    .all(req.user!.orgId) as Array<any>;
  res.json({
    workspaces: rows.map((w) => ({
      id: w.id,
      name: w.name,
      description: w.description || "",
      createdAt: w.created_at,
    })),
  });
});

router.post("/workspaces", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const parsed = workspaceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid workspace details." });
    return;
  }

  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO workspaces (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, req.user!.orgId, parsed.data.name, parsed.data.description || "", now);

  logActivity(
    db,
    req.user!.id,
    "workspace_created",
    "workspace",
    id,
    `Created workspace "${parsed.data.name}"`,
    req.user!.orgId
  );

  res.status(201).json({
    workspace: {
      id,
      name: parsed.data.name,
      description: parsed.data.description || "",
      createdAt: now,
    },
  });
});

router.get("/teams", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.description, t.created_at, COUNT(m.id) AS member_count
       FROM teams t
       LEFT JOIN org_memberships m ON m.team_id = t.id AND m.org_id = t.org_id
       WHERE t.org_id = ?
       GROUP BY t.id
       ORDER BY t.created_at ASC`
    )
    .all(req.user!.orgId) as Array<any>;

  res.json({
    teams: rows.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description || "",
      memberCount: Number(t.member_count || 0),
      createdAt: t.created_at,
    })),
  });
});

router.post("/teams", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const parsed = teamSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid team details." });
    return;
  }

  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare("INSERT INTO teams (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    req.user!.orgId,
    parsed.data.name,
    parsed.data.description || "",
    now
  );

  logActivity(
    db,
    req.user!.id,
    "team_created",
    "team",
    id,
    `Created team "${parsed.data.name}"`,
    req.user!.orgId
  );

  res.status(201).json({
    team: {
      id,
      name: parsed.data.name,
      description: parsed.data.description || "",
      memberCount: 0,
      createdAt: now,
    },
  });
});

router.delete("/teams/:id", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const teamId = String(req.params.id);
  const existing = db
    .prepare("SELECT id, name FROM teams WHERE id = ? AND org_id = ?")
    .get(teamId, req.user!.orgId) as { id: string; name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: "Team not found." });
    return;
  }

  db.prepare("DELETE FROM teams WHERE id = ? AND org_id = ?").run(teamId, req.user!.orgId);
  logActivity(db, req.user!.id, "team_deleted", "team", teamId, `Deleted team "${existing.name}"`, req.user!.orgId);
  res.json({ ok: true });
});

router.get("/members", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, m.role, m.team_id, t.name AS team_name, m.created_at
       FROM org_memberships m
       INNER JOIN users u ON u.id = m.user_id
       LEFT JOIN teams t ON t.id = m.team_id
       WHERE m.org_id = ?
       ORDER BY m.created_at ASC`
    )
    .all(req.user!.orgId) as Array<any>;

  res.json({
    members: rows.map((m) => ({
      userId: m.id,
      email: m.email,
      fullName: m.full_name,
      role: normalizeRole(m.role),
      teamId: m.team_id || null,
      teamName: m.team_name || null,
      joinedAt: m.created_at,
    })),
  });
});

router.patch("/members/:userId/role", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const parsed = updateRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid role payload." });
    return;
  }

  const db = getDb();
  const targetUserId = String(req.params.userId);
  const membership = db
    .prepare(
      `SELECT m.id, m.role, u.email, u.full_name
       FROM org_memberships m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.org_id = ? AND m.user_id = ?`
    )
    .get(req.user!.orgId, targetUserId) as any;

  if (!membership) {
    res.status(404).json({ error: "Organization member not found." });
    return;
  }

  if (membership.role === "owner") {
    res.status(403).json({ error: "The organization owner role cannot be downgraded." });
    return;
  }

  if (parsed.data.role === "admin" && !hasMinRole(req.user!.role, "owner")) {
    res.status(403).json({ error: "Only the organization owner can assign admin roles." });
    return;
  }

  if (parsed.data.teamId) {
    const teamExists = db
      .prepare("SELECT id FROM teams WHERE id = ? AND org_id = ?")
      .get(parsed.data.teamId, req.user!.orgId);
    if (!teamExists) {
      res.status(404).json({ error: "Selected team not found." });
      return;
    }
  }

  const nextTeamId = parsed.data.teamId === undefined ? null : parsed.data.teamId;
  db.prepare("UPDATE org_memberships SET role = ?, team_id = COALESCE(?, team_id) WHERE org_id = ? AND user_id = ?").run(
    parsed.data.role,
    nextTeamId,
    req.user!.orgId,
    targetUserId
  );
  if (parsed.data.teamId === null) {
    db.prepare("UPDATE org_memberships SET team_id = NULL WHERE org_id = ? AND user_id = ?").run(
      req.user!.orgId,
      targetUserId
    );
  }
  db.prepare("UPDATE users SET role = ? WHERE id = ? AND org_id = ?").run(
    parsed.data.role,
    targetUserId,
    req.user!.orgId
  );

  logActivity(
    db,
    req.user!.id,
    "member_role_updated",
    "membership",
    targetUserId,
    `Updated ${membership.email} role to ${parsed.data.role}`,
    req.user!.orgId
  );

  res.json({ ok: true, userId: targetUserId, role: parsed.data.role });
});

router.get("/invitations", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, email, role, status, created_at, expires_at
       FROM org_invitations
       WHERE org_id = ?
       ORDER BY created_at DESC`
    )
    .all(req.user!.orgId) as Array<any>;

  res.json({
    invitations: rows.map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      status: inv.status,
      createdAt: inv.created_at,
      expiresAt: inv.expires_at,
    })),
  });
});

router.post("/invitations", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const parsed = inviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid invitation details." });
    return;
  }

  if (parsed.data.role === "admin" && !hasMinRole(req.user!.role, "owner")) {
    res.status(403).json({ error: "Only the organization owner can invite admins." });
    return;
  }

  const db = getDb();
  const id = crypto.randomUUID();
  const rawToken = crypto.randomBytes(24).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();

  db.prepare(`
    INSERT INTO org_invitations (id, org_id, email, role, invited_by, token_hash, status, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, req.user!.orgId, parsed.data.email.toLowerCase(), parsed.data.role, req.user!.id, tokenHash, now.toISOString(), expiresAt);

  logActivity(
    db,
    req.user!.id,
    "invitation_created",
    "invitation",
    id,
    `Invited ${parsed.data.email.toLowerCase()} as ${parsed.data.role}`,
    req.user!.orgId
  );

  res.status(201).json({
    invitation: {
      id,
      email: parsed.data.email.toLowerCase(),
      role: parsed.data.role,
      status: "pending",
      createdAt: now.toISOString(),
      expiresAt,
      inviteToken: rawToken, // Shown once so admin can copy/share
    },
  });
});

router.delete("/invitations/:id", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = String(req.params.id);
  const del = db
    .prepare("DELETE FROM org_invitations WHERE id = ? AND org_id = ?")
    .run(id, req.user!.orgId);

  if (!del.changes) {
    res.status(404).json({ error: "Invitation not found." });
    return;
  }
  res.json({ ok: true });
});

router.get("/audit-logs", requireRole("admin"), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.id, a.action, a.resource_type, a.resource_id, a.summary, a.created_at, u.email AS actor_email, u.full_name AS actor_name
       FROM activity_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.org_id = ?
       ORDER BY a.created_at DESC
       LIMIT 60`
    )
    .all(req.user!.orgId) as Array<any>;

  res.json({
    logs: rows.map((r) => ({
      id: r.id,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      summary: r.summary,
      actorEmail: r.actor_email || "system",
      actorName: r.actor_name || "System",
      createdAt: r.created_at,
    })),
  });
});

export default router;
