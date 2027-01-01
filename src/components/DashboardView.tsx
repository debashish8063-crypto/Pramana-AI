import React from "react";
import { ArrowRight, Network, Upload } from "lucide-react";
import type { DashboardOverview, NavTab } from "../types/index.ts";

interface DashboardViewProps {
  overview: DashboardOverview | null;
  loading: boolean;
  onNavigate: (tab: NavTab) => void;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  overview,
  loading,
  onNavigate,
}) => {
  if (loading && !overview) {
    return (
      <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950 p-8">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="h-8 w-44 rounded bg-zinc-200 dark:bg-zinc-800" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 rounded-xl bg-zinc-200/70 dark:bg-zinc-800/50" />
            ))}
          </div>
          <div className="h-72 rounded-xl bg-zinc-200/60 dark:bg-zinc-800/40" />
        </div>
      </div>
    );
  }

  const m = overview?.metrics;
  const maxQueries = Math.max(1, ...(overview?.querySeries.map((d) => d.count) || [1]));

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 space-y-7">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Overview
            </h1>
            <p className="mt-1 text-[14px] text-zinc-600 dark:text-zinc-400">
              Your organization's documents, connected knowledge graph, grounded investigations, and workflows.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => onNavigate("graph")}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Network className="w-4 h-4 text-zinc-500" />
              <span>Knowledge Graph</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate("documents")}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>Upload docs</span>
            </button>
          </div>
        </div>

        {/* 4-metric hairline KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-zinc-900/40 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
          <button
            type="button"
            onClick={() => onNavigate("documents")}
            className="p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-zinc-500 dark:text-zinc-400">Documents</div>
            <div className="mt-2 text-[28px] font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 leading-none">
              {m?.totalDocuments ?? 0}
            </div>
            <div className="mt-2 text-[12px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              {m?.readyDocuments ?? 0} ready · {m?.totalChunks ?? 0} chunks
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("graph")}
            className="p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-zinc-500 dark:text-zinc-400">Knowledge Graph</div>
            <div className="mt-2 text-[28px] font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 leading-none">
              {m?.totalEntities ?? 0}
            </div>
            <div className="mt-2 text-[12px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              {m?.totalRelationships ?? 0} verified links
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("investigations")}
            className="p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-zinc-500 dark:text-zinc-400">Investigations</div>
            <div className="mt-2 text-[28px] font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 leading-none">
              {m?.totalQueries ?? 0}
            </div>
            <div className="mt-2 text-[12px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              {m?.totalSessions ?? 0} threads · {m?.avgLatencyMs ? `${m.avgLatencyMs} ms avg` : "no queries"}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("memory")}
            className="p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors cursor-pointer"
          >
            <div className="text-[12px] font-medium text-zinc-500 dark:text-zinc-400">Memory & Workflows</div>
            <div className="mt-2 text-[28px] font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 leading-none">
              {(m?.totalDecisions ?? 0) + (m?.totalWorkflowRuns ?? 0)}
            </div>
            <div className="mt-2 text-[12px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              {m?.totalDecisions ?? 0} decisions · {m?.totalWorkflowRuns ?? 0} runs
            </div>
          </button>
        </div>

        {/* Query activity + Recent Documents */}
        <div className="grid lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-5 flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50">
                Investigation activity
              </h2>
              <span className="text-[12px] font-mono text-zinc-500 tabular-nums">
                Last 7 days
              </span>
            </div>

            <div className="mt-5 flex-1 min-h-[176px]">
              <svg
                viewBox="0 0 420 160"
                className="w-full h-full"
                role="img"
                aria-label="Daily investigation query volume over the last 7 days"
              >
                {[0, 0.5, 1].map((frac) => {
                  const y = 124 - frac * 98;
                  return (
                    <line
                      key={frac}
                      x1="8"
                      x2="412"
                      y1={y}
                      y2={y}
                      className="stroke-zinc-100 dark:stroke-zinc-800"
                      strokeWidth="1"
                    />
                  );
                })}
                {(overview?.querySeries || []).map((point, idx) => {
                  const barHeight = Math.max(4, (point.count / maxQueries) * 96);
                  const x = 18 + idx * 58;
                  const y = 124 - barHeight;
                  return (
                    <g key={point.day}>
                      <rect
                        x={x}
                        y={y}
                        width="32"
                        height={barHeight}
                        rx="4"
                        className={
                          point.count > 0
                            ? "fill-blue-600 dark:fill-blue-500"
                            : "fill-zinc-200/80 dark:fill-zinc-800"
                        }
                      />
                      <text
                        x={x + 16}
                        y={Math.max(14, y - 6)}
                        textAnchor="middle"
                        className="fill-zinc-500 dark:fill-zinc-400 text-[10px] font-mono"
                      >
                        {point.count > 0 ? point.count : ""}
                      </text>
                      <text
                        x={x + 16}
                        y="146"
                        textAnchor="middle"
                        className="fill-zinc-500 dark:fill-zinc-400 text-[11px]"
                      >
                        {point.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50">
                Recent documents
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("documents")}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <span>View all</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            {(!overview?.topDocs || overview.topDocs.length === 0) ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                <p className="text-[13px] text-zinc-500 max-w-xs">
                  Upload PDF, DOCX, TXT, or Markdown documents to populate your Knowledge Base and graph.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate("documents")}
                  className="mt-3 text-[12.5px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Open Knowledge Base
                </button>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {overview.topDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {doc.title}
                      </div>
                      <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        {doc.docVersionLabel} · {doc.fileType.toUpperCase()} · {doc.visibility}
                      </div>
                    </div>
                    <span className="font-mono text-[11.5px] text-zinc-500 shrink-0 tabular-nums">
                      {doc.chunkCount} ch
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent investigations + Recent workflows */}
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50">
                Recent investigations
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("investigations")}
                className="text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Open
              </button>
            </div>
            {(!overview?.recentInvestigations || overview.recentInvestigations.length === 0) ? (
              <div className="px-5 py-10 text-center text-[13px] text-zinc-500">
                No investigations yet. Ask a question grounded in your documents.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {overview.recentInvestigations.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onNavigate("investigations")}
                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors cursor-pointer"
                  >
                    <span className="text-[13px] font-medium text-zinc-800 dark:text-zinc-200 truncate">
                      {s.title}
                    </span>
                    <span className="text-[11.5px] font-mono text-zinc-500 shrink-0 tabular-nums">
                      {s.messageCount} msgs · {formatTime(s.updatedAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50">
                Recent workflows
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("workflows")}
                className="text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Open
              </button>
            </div>
            {(!overview?.recentWorkflows || overview.recentWorkflows.length === 0) ? (
              <div className="px-5 py-10 text-center text-[13px] text-zinc-500">
                No workflow outputs yet. Turn knowledge into reviewed drafts.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {overview.recentWorkflows.map((wf) => (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => onNavigate("workflows")}
                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {wf.title}
                      </div>
                      <div className="text-[11.5px] text-zinc-500 truncate mt-0.5">
                        {wf.templateName} · <span className="capitalize">{wf.status}</span>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-zinc-500 shrink-0 tabular-nums">
                      {formatTime(wf.updatedAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent activity log */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800">
            <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50">
              Recent activity
            </h2>
          </div>

          {(!overview?.recentActivity || overview.recentActivity.length === 0) ? (
            <div className="px-5 py-10 text-center text-[13px] text-zinc-500 dark:text-zinc-400">
              Activity logs will appear here as documents, graph extractions, and workflows run.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {overview.recentActivity.map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[13px]"
                >
                  <span className="text-zinc-800 dark:text-zinc-200">{item.summary}</span>
                  <span className="font-mono text-[11.5px] text-zinc-500 dark:text-zinc-400 shrink-0 tabular-nums">
                    {formatTime(item.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
