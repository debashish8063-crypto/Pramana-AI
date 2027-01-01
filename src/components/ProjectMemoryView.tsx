import React, { useCallback, useEffect, useState } from "react";
import { History, Loader2, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { api } from "../services/api.ts";
import type { MemoryRecord, OrgRole } from "../types/index.ts";

interface ProjectMemoryViewProps {
  userRole: OrgRole;
  onDataChanged: () => void;
}

const RECORD_TYPES: Array<{ id: string; label: string }> = [
  { id: "all", label: "All records" },
  { id: "decision", label: "Decisions" },
  { id: "requirement", label: "Requirements" },
  { id: "unresolved_issue", label: "Open issues" },
  { id: "milestone", label: "Milestones" },
  { id: "task", label: "Tasks" },
];

export const ProjectMemoryView: React.FC<ProjectMemoryViewProps> = ({ userRole, onDataChanged }) => {
  const canEdit = userRole !== "viewer";
  const [records, setRecords] = useState<MemoryRecord[]>([]);
  const [recordType, setRecordType] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newType, setNewType] = useState<MemoryRecord["recordType"]>("decision");
  const [newProject, setNewProject] = useState("Core Platform");
  const [newTitle, setNewTitle] = useState("");
  const [newRationale, setNewRationale] = useState("");
  const [newAlternatives, setNewAlternatives] = useState("");

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.intelligence.memory({
        recordType: recordType === "all" ? undefined : recordType,
        search: search.trim() || undefined,
      });
      setRecords(res.records);
    } catch (err: any) {
      setError(err?.message || "Failed to load project memory.");
    } finally {
      setLoading(false);
    }
  }, [recordType, search]);

  useEffect(() => {
    loadRecords();
  }, [recordType]);

  const handleExtractAll = async () => {
    setExtracting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.intelligence.extractMemoryAll();
      setNotice(
        `Extracted ${res.extractedCount} decision, requirement, and milestone record(s) across ${res.processedDocuments} document(s).`
      );
      await loadRecords();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Project memory extraction failed.");
    } finally {
      setExtracting(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.intelligence.createMemory({
        recordType: newType,
        projectName: newProject.trim() || "Core Platform",
        title: newTitle.trim(),
        rationale: newRationale.trim(),
        alternatives: newAlternatives
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setShowCreate(false);
      setNewTitle("");
      setNewRationale("");
      setNewAlternatives("");
      await loadRecords();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Failed to save memory record.");
    }
  };

  const handleStatusChange = async (id: string, status: MemoryRecord["status"]) => {
    try {
      await api.intelligence.updateMemory(id, { status });
      await loadRecords();
    } catch (err: any) {
      setError(err?.message || "Failed to update record status.");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.intelligence.deleteMemory(id);
      await loadRecords();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Failed to delete record.");
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Project Memory
            </h1>
            <p className="mt-1 text-[14px] text-zinc-600 dark:text-zinc-400">
              Track architectural decisions (ADRs), rejected alternatives, requirements, unresolved questions, and milestones over time.
            </p>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px] font-medium cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add record</span>
              </button>
              <button
                type="button"
                disabled={extracting}
                onClick={handleExtractAll}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                <span>{extracting ? "Extracting..." : "Extract from docs"}</span>
              </button>
            </div>
          )}
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && loadRecords()}
              placeholder="Search decisions or projects..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[13px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            {RECORD_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRecordType(t.id)}
                className={`px-2.5 py-1 rounded-md text-[12px] font-medium cursor-pointer whitespace-nowrap ${
                  recordType === t.id
                    ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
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

        {showCreate && canEdit && (
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-3"
          >
            <h2 className="text-[14px] font-semibold">Record decision or requirement</h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as MemoryRecord["recordType"])}
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              >
                <option value="decision">Decision (ADR)</option>
                <option value="requirement">Requirement</option>
                <option value="unresolved_issue">Unresolved issue</option>
                <option value="milestone">Milestone</option>
                <option value="task">Task</option>
              </select>
              <input
                type="text"
                value={newProject}
                onChange={(e) => setNewProject(e.target.value)}
                placeholder="Project name"
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              />
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Decision title"
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              />
            </div>
            <textarea
              rows={2}
              required
              value={newRationale}
              onChange={(e) => setNewRationale(e.target.value)}
              placeholder="Rationale and context..."
              className="w-full p-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
            />
            <textarea
              rows={2}
              value={newAlternatives}
              onChange={(e) => setNewAlternatives(e.target.value)}
              placeholder="Rejected alternatives (one per line, optional)"
              className="w-full p-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="h-9 px-3 rounded-lg text-[13px] text-zinc-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-blue-600 text-white text-[13px] font-medium cursor-pointer"
              >
                Save record
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="py-12 text-center text-[13px] text-zinc-500">Loading project memory timeline...</div>
        ) : records.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 px-6 py-16 text-center">
            <History className="w-7 h-7 text-zinc-400 mx-auto mb-2.5" />
            <p className="text-[14.5px] font-medium text-zinc-900 dark:text-zinc-100">
              No project memory records yet
            </p>
            <p className="mt-1 text-[13px] text-zinc-500">
              Click <strong>Extract from docs</strong> to pull ADRs, requirements, and open issues from your Knowledge Base.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {records.map((rec) => (
              <div
                key={rec.id}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-2.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">{rec.title}</h2>
                    <div className="text-[12px] text-zinc-500 mt-0.5">
                      <span className="capitalize font-medium text-zinc-700 dark:text-zinc-300">
                        {rec.recordType.replace(/_/g, " ")}
                      </span>
                      {" · "}
                      <span>{rec.projectName}</span>
                      {rec.decidedAt && (
                        <>
                          {" · "}
                          <span className="font-mono">{rec.decidedAt}</span>
                        </>
                      )}
                      {rec.documentTitle && (
                        <>
                          {" · "}
                          <span>{rec.documentTitle}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        aria-label="Record status"
                        value={rec.status}
                        onChange={(e) => handleStatusChange(rec.id, e.target.value as MemoryRecord["status"])}
                        className="h-8 px-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px]"
                      >
                        <option value="active">Active</option>
                        <option value="open">Open</option>
                        <option value="resolved">Resolved</option>
                        <option value="superseded">Superseded</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleDelete(rec.id)}
                        className="p-1.5 text-zinc-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-[13.5px] text-zinc-700 dark:text-zinc-300 leading-relaxed">{rec.rationale}</p>

                {rec.alternatives.length > 0 && (
                  <div className="text-[12.5px] text-zinc-600 dark:text-zinc-400">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">Rejected alternatives:</span>{" "}
                    {rec.alternatives.join(" · ")}
                  </div>
                )}

                {rec.evidenceExcerpt && (
                  <p className="text-[12px] text-zinc-500 italic pt-1 border-t border-zinc-100 dark:border-zinc-800">
                    "{rec.evidenceExcerpt}"
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
