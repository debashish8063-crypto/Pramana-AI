import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, Plus, Trash2, X } from "lucide-react";
import { api } from "../services/api.ts";
import type { OrgRole, User } from "../types/index.ts";

interface SettingsViewProps {
  user: User;
  onUserOrgNameChanged: (nextName: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ user, onUserOrgNameChanged }) => {
  const isAdmin = user.role === "owner" || user.role === "admin";
  const [orgName, setOrgName] = useState(user.orgName);
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string; description: string }>>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string; description: string; memberCount: number }>>([]);
  const [members, setMembers] = useState<
    Array<{ userId: string; email: string; fullName: string; role: OrgRole; teamId: string | null; teamName: string | null }>
  >([]);
  const [invitations, setInvitations] = useState<
    Array<{ id: string; email: string; role: OrgRole; status: string; expiresAt: string }>
  >([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: string; action: string; summary: string; actorEmail: string; createdAt: string }>
  >([]);

  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [newTeamName, setNewTeamName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "editor" | "viewer">("editor");
  const [latestInviteToken, setLatestInviteToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [orgRes, wsRes, tRes, mRes] = await Promise.all([
        api.org.get(),
        api.org.workspaces(),
        api.org.teams(),
        api.org.members(),
      ]);
      setOrgName(orgRes.organization.name);
      setWorkspaces(wsRes.workspaces);
      setTeams(tRes.teams);
      setMembers(mRes.members);

      if (isAdmin) {
        const [invRes, logRes] = await Promise.all([api.org.invitations(), api.org.auditLogs()]);
        setInvitations(invRes.invitations);
        setAuditLogs(logRes.logs);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load organization settings.");
    }
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRenameOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api.org.rename(orgName.trim());
      onUserOrgNameChanged(res.organization.name);
      setNotice("Organization name updated.");
    } catch (err: any) {
      setError(err?.message || "Failed to rename organization.");
    }
  };

  const handleAddWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;
    setError(null);
    try {
      await api.org.createWorkspace({ name: newWorkspaceName.trim() });
      setNewWorkspaceName("");
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Failed to create workspace.");
    }
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamName.trim()) return;
    setError(null);
    try {
      await api.org.createTeam({ name: newTeamName.trim() });
      setNewTeamName("");
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Failed to create team.");
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setError(null);
    setLatestInviteToken(null);
    try {
      const res = await api.org.createInvitation({ email: inviteEmail.trim(), role: inviteRole });
      setInviteEmail("");
      setLatestInviteToken(res.invitation.inviteToken);
      setNotice(`Invitation created for ${res.invitation.email}. Share the one-time token below.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Failed to create invitation.");
    }
  };

  const handleRoleUpdate = async (userId: string, role: "admin" | "editor" | "viewer") => {
    setError(null);
    try {
      await api.org.updateMemberRole(userId, { role });
      await loadAll();
    } catch (err: any) {
      setError(err?.message || "Failed to update member role.");
    }
  };

  const handleCopyToken = async () => {
    if (!latestInviteToken) return;
    try {
      await navigator.clipboard.writeText(latestInviteToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
      <div className="max-w-5xl mx-auto px-4 sm:px-8 py-8 space-y-6">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Settings
          </h1>
          <p className="mt-1 text-[14px] text-zinc-600 dark:text-zinc-400">
            Manage organization details, workspaces, teams, member RBAC roles, invitations, and audit history.
          </p>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-[13px] text-red-700 dark:text-red-300 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {notice && (
          <div className="px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/35 text-[13px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Organization */}
        <form
          onSubmit={handleRenameOrg}
          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-3"
        >
          <h2 className="text-[14.5px] font-semibold text-zinc-900 dark:text-zinc-50">Organization</h2>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              disabled={!isAdmin}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="flex-1 h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13.5px] disabled:opacity-60"
            />
            {isAdmin && (
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium cursor-pointer shrink-0"
              >
                Save name
              </button>
            )}
          </div>
          <p className="text-[12px] text-zinc-500">
            Your current role: <strong className="capitalize text-zinc-700 dark:text-zinc-300">{user.role}</strong>
          </p>
        </form>

        {/* Workspaces & Teams */}
        <div className="grid md:grid-cols-2 gap-5">
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-3">
            <h2 className="text-[14.5px] font-semibold">Workspaces ({workspaces.length})</h2>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {workspaces.map((ws) => (
                <div key={ws.id} className="py-2 text-[13px]">
                  <div className="font-medium text-zinc-900 dark:text-zinc-100">{ws.name}</div>
                  {ws.description && <div className="text-[12px] text-zinc-500">{ws.description}</div>}
                </div>
              ))}
            </div>
            {isAdmin && (
              <form onSubmit={handleAddWorkspace} className="flex gap-2 pt-2">
                <input
                  type="text"
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="New workspace name"
                  className="flex-1 h-8 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12.5px]"
                />
                <button type="submit" className="h-8 px-3 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-3">
            <h2 className="text-[14.5px] font-semibold">Teams ({teams.length})</h2>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {teams.length === 0 ? (
                <p className="py-3 text-[12.5px] text-zinc-500">No teams created yet.</p>
              ) : (
                teams.map((t) => (
                  <div key={t.id} className="py-2 flex items-center justify-between text-[13px]">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{t.name}</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.org.deleteTeam(t.id);
                          loadAll();
                        }}
                        className="text-zinc-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
            {isAdmin && (
              <form onSubmit={handleAddTeam} className="flex gap-2 pt-2">
                <input
                  type="text"
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="New team name"
                  className="flex-1 h-8 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12.5px]"
                />
                <button type="submit" className="h-8 px-3 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Members & RBAC */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800">
            <h2 className="text-[14.5px] font-semibold">Members & Roles ({members.length})</h2>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {members.map((m) => (
              <div key={m.userId} className="px-5 py-3 flex items-center justify-between gap-3 text-[13px]">
                <div className="min-w-0">
                  <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{m.fullName}</div>
                  <div className="text-[12px] text-zinc-500 truncate">{m.email}</div>
                </div>
                {isAdmin && m.role !== "owner" ? (
                  <select
                    value={m.role}
                    onChange={(e) =>
                      handleRoleUpdate(m.userId, e.target.value as "admin" | "editor" | "viewer")
                    }
                    className="h-8 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px]"
                  >
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                    {user.role === "owner" && <option value="admin">Admin</option>}
                  </select>
                ) : (
                  <span className="text-[12px] font-mono uppercase text-zinc-500">{m.role}</span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Invitations (Admin/Owner only) */}
        {isAdmin && (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-4">
            <h2 className="text-[14.5px] font-semibold">Invite members</h2>
            <form onSubmit={handleInvite} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="flex-1 h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "admin" | "editor" | "viewer")}
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              >
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
                {user.role === "owner" && <option value="admin">Admin</option>}
              </select>
              <button type="submit" className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium cursor-pointer shrink-0">
                Create invite
              </button>
            </form>

            {latestInviteToken && (
              <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-between gap-3">
                <code className="text-[12px] font-mono text-zinc-800 dark:text-zinc-200 break-all">
                  {latestInviteToken}
                </code>
                <button
                  type="button"
                  onClick={handleCopyToken}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 text-[11.5px] cursor-pointer shrink-0"
                >
                  {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedToken ? "Copied" : "Copy"}</span>
                </button>
              </div>
            )}

            {invitations.length > 0 && (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 pt-2">
                {invitations.map((inv) => (
                  <div key={inv.id} className="py-2 flex items-center justify-between text-[12.5px]">
                    <span>
                      {inv.email} · <span className="capitalize text-zinc-500">{inv.role}</span> ·{" "}
                      <span className="capitalize font-mono text-zinc-500">{inv.status}</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.org.deleteInvitation(inv.id);
                        loadAll();
                      }}
                      className="text-zinc-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Audit Logs (Admin/Owner only) */}
        {isAdmin && (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800">
              <h2 className="text-[14.5px] font-semibold">Audit logs</h2>
            </div>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-72 overflow-y-auto">
              {auditLogs.length === 0 ? (
                <p className="p-6 text-center text-[13px] text-zinc-500">No audit events recorded yet.</p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[12.5px]">
                    <span className="text-zinc-800 dark:text-zinc-200">
                      <span className="font-mono text-zinc-500">{log.actorEmail}:</span> {log.summary}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
