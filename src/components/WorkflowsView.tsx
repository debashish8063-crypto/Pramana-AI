import React, { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Play, Trash2, Workflow, X } from "lucide-react";
import { api } from "../services/api.ts";
import type { DocumentItem, OrgRole, WorkflowRun, WorkflowTemplate } from "../types/index.ts";
import { MarkdownMessage } from "./MarkdownMessage.tsx";

interface WorkflowsViewProps {
  documents: DocumentItem[];
  userRole: OrgRole;
  onDataChanged: () => void;
}

export const WorkflowsView: React.FC<WorkflowsViewProps> = ({
  documents,
  userRole,
  onDataChanged,
}) => {
  const canEdit = userRole !== "viewer";
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [scopeId, setScopeId] = useState("");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [tRes, rRes] = await Promise.all([
        api.intelligence.workflowTemplates(),
        api.intelligence.workflowRuns(),
      ]);
      setTemplates(tRes.templates);
      if (tRes.templates.length > 0 && !selectedTemplateId) {
        setSelectedTemplateId(tRes.templates[0].id);
        setPrompt(tRes.templates[0].defaultPrompt);
      }
      setRuns(rRes.runs);
      if (rRes.runs.length > 0 && !activeRunId) {
        setActiveRunId(rRes.runs[0].id);
        setDraftMarkdown(rRes.runs[0].outputMarkdown);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load workflows.");
    }
  }, [selectedTemplateId, activeRunId]);

  useEffect(() => {
    loadData();
  }, []);

  const selectedTemplate = templates.find((t) => t.id === selectedTemplateId) || null;
  const activeRun = runs.find((r) => r.id === activeRunId) || null;

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplateId) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.intelligence.runWorkflow({
        templateId: selectedTemplateId,
        title: title.trim() || selectedTemplate?.name,
        inputPrompt: prompt.trim() || undefined,
        documentScopeId: scopeId || null,
      });
      setTitle("");
      await loadData();
      setActiveRunId(res.run.id);
      setDraftMarkdown(res.run.outputMarkdown);
      setEditMode(false);
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Workflow execution failed.");
    } finally {
      setRunning(false);
    }
  };

  const handleSaveOutput = async (status?: WorkflowRun["status"]) => {
    if (!activeRun) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.intelligence.updateWorkflowRun(activeRun.id, {
        outputMarkdown: draftMarkdown,
        status,
      });
      setRuns((prev) => prev.map((r) => (r.id === res.run.id ? res.run : r)));
      setEditMode(false);
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Failed to save workflow output.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.intelligence.deleteWorkflowRun(id);
      setRuns((prev) => {
        const next = prev.filter((r) => r.id !== id);
        if (activeRunId === id) {
          setActiveRunId(next[0]?.id || null);
          setDraftMarkdown(next[0]?.outputMarkdown || "");
        }
        return next;
      });
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Failed to delete workflow run.");
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
      <div className="max-w-7xl mx-auto px-4 sm:px-8 py-8 space-y-6">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Workflows
          </h1>
          <p className="mt-1 text-[14px] text-zinc-600 dark:text-zinc-400">
            Convert grounded knowledge into editable engineering drafts across 9 reusable templates. Outputs remain drafts until explicitly approved.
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

        {/* Template selector + runner */}
        {canEdit && (
          <form
            onSubmit={handleRun}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-4"
          >
            <div className="grid sm:grid-cols-3 gap-2">
              {templates.map((tpl) => {
                const active = tpl.id === selectedTemplateId;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setSelectedTemplateId(tpl.id);
                      setPrompt(tpl.defaultPrompt);
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      active
                        ? "border-blue-500 bg-blue-50/40 dark:bg-blue-950/25"
                        : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                      {tpl.name}
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 line-clamp-2">
                      {tpl.description}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`Output title (default: ${selectedTemplate?.name || "Draft"})`}
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              />
              <select
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              >
                <option value="">All workspace documents</option>
                {documents
                  .filter((d) => d.status === "ready")
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      Scope: {d.title}
                    </option>
                  ))}
              </select>
            </div>

            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full p-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={running}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium disabled:opacity-60 cursor-pointer"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>{running ? "Generating draft..." : "Run workflow"}</span>
              </button>
            </div>
          </form>
        )}

        {/* Run history & editable draft viewer */}
        {runs.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 px-6 py-14 text-center">
            <Workflow className="w-7 h-7 text-zinc-400 mx-auto mb-2.5" />
            <p className="text-[14px] font-medium text-zinc-900 dark:text-zinc-100">No workflow outputs yet</p>
            <p className="mt-1 text-[13px] text-zinc-500">Select a template above to generate your first citation-grounded deliverable.</p>
          </div>
        ) : (
          <div className="grid lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 divide-y divide-zinc-100 dark:divide-zinc-800 h-fit">
              {runs.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setActiveRunId(r.id);
                    setDraftMarkdown(r.outputMarkdown);
                    setEditMode(false);
                  }}
                  className={`w-full text-left px-4 py-3 cursor-pointer ${
                    activeRun?.id === r.id ? "bg-zinc-100 dark:bg-zinc-800/80" : "hover:bg-zinc-50 dark:hover:bg-zinc-900"
                  }`}
                >
                  <div className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {r.title}
                  </div>
                  <div className="text-[11.5px] text-zinc-500 mt-0.5">
                    {r.templateName} · <span className="capitalize">{r.status}</span>
                  </div>
                </button>
              ))}
            </div>

            {activeRun && (
              <div className="lg:col-span-8 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[17px] font-semibold text-zinc-900 dark:text-zinc-50">
                      {activeRun.title}
                    </h2>
                    <p className="text-[12px] text-zinc-500 mt-0.5">
                      {activeRun.templateName} · <span className="capitalize font-medium">{activeRun.status}</span>
                      {activeRun.approvedBy ? ` · Reviewed by ${activeRun.approvedBy}` : ""}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setEditMode((v) => !v)}
                        className="h-8 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 text-[12px] font-medium cursor-pointer"
                      >
                        {editMode ? "Preview" : "Edit"}
                      </button>
                      {editMode && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleSaveOutput()}
                          className="h-8 px-2.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer"
                        >
                          Save
                        </button>
                      )}
                      {activeRun.status !== "approved" && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleSaveOutput("approved")}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-medium cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(activeRun.id)}
                        className="p-1.5 text-zinc-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {editMode ? (
                  <textarea
                    rows={14}
                    value={draftMarkdown}
                    onChange={(e) => setDraftMarkdown(e.target.value)}
                    className="w-full p-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-[12.5px] leading-relaxed"
                  />
                ) : (
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
                    <MarkdownMessage content={activeRun.outputMarkdown} />
                  </div>
                )}

                {activeRun.citations.length > 0 && (
                  <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 text-[12px] text-zinc-500">
                    Sources:{" "}
                    {activeRun.citations
                      .map((c) => `[${c.citationNumber}] ${c.documentTitle}`)
                      .join(" · ")}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
