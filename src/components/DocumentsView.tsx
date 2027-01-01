import React, { useRef, useState } from "react";
import {
  Database,
  Eye,
  FileText,
  Globe,
  History,
  Loader2,
  Lock,
  Network,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from "lucide-react";
import { api } from "../services/api.ts";
import type { DocumentChunk, DocumentItem, DocumentVersion, OrgRole } from "../types/index.ts";

interface DocumentsViewProps {
  documents: DocumentItem[];
  loading: boolean;
  userRole: OrgRole;
  onRefresh: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  documents,
  loading,
  userRole,
  onRefresh,
}) => {
  const canEdit = userRole !== "viewer";
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "ready" | "processing" | "failed">("all");
  const [uploadVisibility, setUploadVisibility] = useState<"workspace" | "private">("workspace");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  const [inspectDoc, setInspectDoc] = useState<{
    title: string;
    fileType: string;
    pageCount: number;
    docVersionLabel?: string;
    chunks: DocumentChunk[];
  } | null>(null);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const [versionsModal, setVersionsModal] = useState<{
    title: string;
    versions: DocumentVersion[];
  } | null>(null);

  const [versionTarget, setVersionTarget] = useState<DocumentItem | null>(null);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [versionLabel, setVersionLabel] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [uploadingVersion, setUploadingVersion] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = async (fileList: FileList | null) => {
    if (!canEdit || !fileList || fileList.length === 0) return;
    setError(null);
    setNotice(null);
    setUploading(true);

    const files = Array.from(fileList);
    let successCount = 0;
    const errors: string[] = [];

    for (const file of files) {
      try {
        await api.documents.upload(file, { visibility: uploadVisibility });
        successCount++;
      } catch (err: any) {
        errors.push(`${file.name}: ${err?.message || "Upload failed."}`);
      }
    }

    await onRefresh();
    setUploading(false);

    if (successCount > 0) {
      setNotice(`Uploaded and indexed ${successCount} document${successCount === 1 ? "" : "s"}.`);
    }
    if (errors.length > 0) {
      setError(errors.join(" "));
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleLoadSample = async () => {
    if (!canEdit) return;
    setError(null);
    setNotice(null);
    setLoadingSample(true);
    try {
      const res = await api.documents.loadSample();
      await onRefresh();
      setNotice(res.message);
    } catch (err: any) {
      setError(err?.message || "Failed to load sample engineering documents.");
    } finally {
      setLoadingSample(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setDeletingId(id);
    try {
      const res = await api.documents.remove(id);
      setConfirmDeleteId(null);
      await onRefresh();
      setNotice(
        `Removed document, ${res.deletedVectors} vector chunks, and ${res.deletedEdges ?? 0} graph edges.`
      );
    } catch (err: any) {
      setError(err?.message || "Failed to delete document.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleReindex = async (doc: DocumentItem) => {
    setError(null);
    setNotice(null);
    setBusyDocId(doc.id);
    try {
      await api.documents.reindex(doc.id);
      await onRefresh();
      setNotice(`Reindexed "${doc.title}".`);
    } catch (err: any) {
      setError(err?.message || "Failed to reindex document.");
    } finally {
      setBusyDocId(null);
    }
  };

  const handleAnalyze = async (doc: DocumentItem) => {
    setError(null);
    setNotice(null);
    setBusyDocId(doc.id);
    try {
      const res = await api.documents.analyze(doc.id);
      await onRefresh();
      setNotice(
        `Extracted ${res.graph.entitiesCount} entities, ${res.graph.relationshipsCount} verified relationships, and ${res.memoryRecords} memory records from "${doc.title}".`
      );
    } catch (err: any) {
      setError(err?.message || "Failed to extract intelligence from document.");
    } finally {
      setBusyDocId(null);
    }
  };

  const handleToggleVisibility = async (doc: DocumentItem) => {
    setError(null);
    setBusyDocId(doc.id);
    const next = doc.visibility === "workspace" ? "private" : "workspace";
    try {
      await api.documents.setVisibility(doc.id, next);
      await onRefresh();
      setNotice(`Set "${doc.title}" visibility to ${next}.`);
    } catch (err: any) {
      setError(err?.message || "Failed to update visibility.");
    } finally {
      setBusyDocId(null);
    }
  };

  const handleInspect = async (id: string) => {
    setError(null);
    setLoadingChunks(true);
    try {
      const res = await api.documents.chunks(id);
      setInspectDoc({
        title: res.document.title,
        fileType: res.document.fileType,
        pageCount: res.document.pageCount,
        docVersionLabel: res.document.docVersionLabel,
        chunks: res.chunks,
      });
    } catch (err: any) {
      setError(err?.message || "Failed to load document chunks.");
    } finally {
      setLoadingChunks(false);
    }
  };

  const handleViewVersions = async (doc: DocumentItem) => {
    setError(null);
    try {
      const res = await api.documents.versions(doc.id);
      setVersionsModal({ title: doc.title, versions: res.versions });
    } catch (err: any) {
      setError(err?.message || "Failed to load version history.");
    }
  };

  const handleUploadNewVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionTarget || !versionFile) return;
    setUploadingVersion(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.documents.uploadVersion(versionTarget.id, versionFile, {
        versionLabel: versionLabel.trim() || undefined,
        changeNote: changeNote.trim() || undefined,
      });
      await onRefresh();
      setVersionTarget(null);
      setVersionFile(null);
      setVersionLabel("");
      setChangeNote("");
      setNotice(
        `Updated "${res.document.title}" to ${res.document.docVersionLabel} and reindexed embeddings.`
      );
    } catch (err: any) {
      setError(err?.message || "Failed to upload document version.");
    } finally {
      setUploadingVersion(false);
    }
  };

  const filteredDocs = documents.filter((doc) => {
    if (statusFilter !== "all" && doc.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      doc.title.toLowerCase().includes(q) ||
      doc.filename.toLowerCase().includes(q) ||
      doc.fileType.toLowerCase().includes(q) ||
      doc.sourceType.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Knowledge Base
            </h1>
            <p className="mt-1 text-[14px] text-zinc-600 dark:text-zinc-400">
              Manage versioned documents, visibility controls, vector reindexing, and intelligence extraction.
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={loadingSample || uploading}
              onClick={handleLoadSample}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
            >
              {loadingSample ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
              <span>{loadingSample ? "Indexing samples..." : "Load sample engineering docs"}</span>
            </button>
          )}
        </div>

        {/* Upload dropzone */}
        {canEdit ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`rounded-xl border border-dashed transition-colors px-6 py-7 text-center ${
              dragging
                ? "border-blue-500 bg-blue-50/50 dark:bg-blue-950/25"
                : "border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900/40"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,application/pdf,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <div className="w-9 h-9 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center mx-auto">
              {uploading ? <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> : <Upload className="w-5 h-5" />}
            </div>
            <p className="mt-2.5 text-[14px] font-medium text-zinc-900 dark:text-zinc-100">
              {uploading ? "Extracting text and generating embeddings..." : "Drop documents here or browse files"}
            </p>
            <p className="mt-1 text-[12.5px] text-zinc-500 dark:text-zinc-400">
              PDF, DOCX, TXT, or MD · Max 15 MB · Magic-byte & MIME validated
            </p>
            <div className="mt-4 flex items-center justify-center gap-3 flex-wrap">
              <select
                aria-label="Default upload visibility"
                value={uploadVisibility}
                onChange={(e) => setUploadVisibility(e.target.value as "workspace" | "private")}
                className="h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12.5px] text-zinc-700 dark:text-zinc-200"
              >
                <option value="workspace">Shared with workspace</option>
                <option value="private">Private to me</option>
              </select>
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span>Select files</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 text-[13px] text-zinc-600 dark:text-zinc-400">
            Your account has <strong className="text-zinc-900 dark:text-zinc-100">viewer</strong> permissions. You can browse and inspect workspace documents, while uploads and edits require editor access.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-[13px] text-red-700 dark:text-red-300 flex items-start justify-between gap-3"
          >
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-red-500 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {notice && (
          <div className="px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/35 text-[13px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-emerald-600 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Filter toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, filename, or source..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 self-start">
            {(["all", "ready", "processing", "failed"] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1 rounded-md text-[12px] font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === status
                    ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        {/* Documents table */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-11 rounded bg-zinc-100 dark:bg-zinc-800/60" />
              ))}
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <FileText className="w-7 h-7 text-zinc-400 mx-auto mb-2.5" />
              <p className="text-[14px] font-medium text-zinc-900 dark:text-zinc-100">
                {documents.length === 0 ? "No documents indexed yet" : "No matching documents"}
              </p>
              <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
                {documents.length === 0
                  ? "Upload PDF, DOCX, TXT, or Markdown files above or load the sample corpus to populate your Knowledge Graph, Memory, and Workflows."
                  : "Adjust your search or status filter."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[12px] font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="py-3 pl-5 pr-3">Document</th>
                    <th className="py-3 px-3">Version</th>
                    <th className="py-3 px-3">Visibility</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Chunks</th>
                    <th className="py-3 px-3">Updated</th>
                    <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-[13px]">
                  {filteredDocs.map((doc) => {
                    const isBusy = busyDocId === doc.id;
                    return (
                      <tr key={doc.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/35 transition-colors">
                        <td className="py-3 pl-5 pr-3 max-w-[300px]">
                          <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{doc.title}</div>
                          <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                            {doc.filename} · <span className="uppercase">{doc.fileType}</span> · {doc.sourceType} · {formatBytes(doc.fileSize)}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono text-[12px] text-zinc-600 dark:text-zinc-400">
                          <button
                            type="button"
                            onClick={() => handleViewVersions(doc)}
                            className="inline-flex items-center gap-1 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                            title="View version history"
                          >
                            <History className="w-3.5 h-3.5" />
                            <span>{doc.docVersionLabel || `v${doc.versionNumber}`}</span>
                          </button>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={!canEdit || isBusy}
                            onClick={() => handleToggleVisibility(doc)}
                            className="inline-flex items-center gap-1 text-[12px] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:cursor-default cursor-pointer"
                            title={canEdit ? "Toggle workspace/private visibility" : undefined}
                          >
                            {doc.visibility === "private" ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                            <span className="capitalize">{doc.visibility}</span>
                          </button>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`text-[12px] font-medium ${
                              doc.status === "ready"
                                ? "text-emerald-700 dark:text-emerald-400"
                                : doc.status === "failed"
                                ? "text-red-700 dark:text-red-400"
                                : "text-amber-700 dark:text-amber-400"
                            }`}
                          >
                            {doc.status === "ready" ? "Ready" : doc.status === "failed" ? "Failed" : "Processing"}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[12.5px] text-zinc-700 dark:text-zinc-300">
                          {doc.chunkCount}
                        </td>
                        <td className="py-3 px-3 text-[12px] font-mono text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                          {formatDate(doc.updatedAt)}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            {doc.status === "ready" && (
                              <button
                                type="button"
                                onClick={() => handleInspect(doc.id)}
                                title="Inspect chunks"
                                aria-label={`Inspect chunks for ${doc.title}`}
                                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                            {canEdit && doc.status === "ready" && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleAnalyze(doc)}
                                  title="Extract knowledge graph & project memory"
                                  aria-label={`Analyze ${doc.title}`}
                                  className="p-1.5 rounded-md text-zinc-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                                >
                                  {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Network className="w-4 h-4" />}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setVersionTarget(doc);
                                    setVersionLabel(`v${doc.versionNumber + 1}.0`);
                                    setChangeNote("");
                                    setVersionFile(null);
                                  }}
                                  title="Upload new version"
                                  aria-label={`Upload new version for ${doc.title}`}
                                  className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                >
                                  <UploadCloud className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleReindex(doc)}
                                  title="Reindex embeddings"
                                  aria-label={`Reindex ${doc.title}`}
                                  className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {canEdit &&
                              (confirmDeleteId === doc.id ? (
                                <div className="inline-flex items-center gap-1 ml-1">
                                  <button
                                    type="button"
                                    disabled={deletingId === doc.id}
                                    onClick={() => handleDelete(doc.id)}
                                    className="px-2 py-1 rounded bg-red-600 text-white text-[11.5px] font-medium hover:bg-red-700 cursor-pointer"
                                  >
                                    {deletingId === doc.id ? "..." : "Delete"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1 rounded text-[11.5px] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(doc.id)}
                                  title="Delete document and linked vectors/graph"
                                  aria-label={`Delete ${doc.title}`}
                                  className="p-1.5 rounded-md text-zinc-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Upload New Version Modal */}
      {versionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60">
          <form
            onSubmit={handleUploadNewVersion}
            className="w-full max-w-md rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15.5px] font-semibold text-zinc-900 dark:text-zinc-50">
                  Upload new version
                </h2>
                <p className="text-[12.5px] text-zinc-500 mt-0.5 truncate">{versionTarget.title}</p>
              </div>
              <button type="button" onClick={() => setVersionTarget(null)} className="text-zinc-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Replacement file (PDF, DOCX, TXT, MD)
              </label>
              <input
                type="file"
                required
                accept=".pdf,.docx,.txt,.md"
                onChange={(e) => setVersionFile(e.target.files?.[0] || null)}
                className="w-full text-[13px] text-zinc-700 dark:text-zinc-300"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Version label
              </label>
              <input
                type="text"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                placeholder="v2.0"
                className="w-full h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Change note
              </label>
              <input
                type="text"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                placeholder="Describe what changed in this revision"
                className="w-full h-9 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13px]"
              />
            </div>

            <p className="text-[12px] text-zinc-500 leading-relaxed">
              Uploading a new version replaces the active chunks, reindexes embeddings, and preserves the previous revision in version history.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVersionTarget(null)}
                className="h-9 px-3.5 rounded-lg text-[13px] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!versionFile || uploadingVersion}
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium disabled:opacity-60 cursor-pointer"
              >
                {uploadingVersion ? "Processing..." : "Publish version"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Version History Modal */}
      {versionsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60">
          <div className="w-full max-w-lg max-h-[80vh] flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[15.5px] font-semibold text-zinc-900 dark:text-zinc-50 truncate">
                  Version History
                </h2>
                <p className="text-[12px] text-zinc-500 truncate">{versionsModal.title}</p>
              </div>
              <button type="button" onClick={() => setVersionsModal(null)} className="text-zinc-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
              {versionsModal.versions.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-zinc-500">No version history entries recorded yet.</div>
              ) : (
                versionsModal.versions.map((v) => (
                  <div key={v.id} className="px-5 py-3.5 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        v{v.versionNumber} ({v.versionLabel})
                      </span>
                      <span className="font-mono text-[11.5px] text-zinc-500">{formatDate(v.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-zinc-600 dark:text-zinc-400">{v.changeNote || "—"}</p>
                    <p className="mt-1 text-[11.5px] font-mono text-zinc-500">
                      {v.chunkCount} chunks · {formatBytes(v.fileSize)} · SHA {v.sha256.slice(0, 10)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Chunk Inspector Modal */}
      {(inspectDoc || loadingChunks) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60">
          <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold text-zinc-900 dark:text-zinc-50 truncate">
                  {inspectDoc?.title || "Loading indexed chunks..."}
                </h2>
                {inspectDoc && (
                  <p className="text-[12px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {inspectDoc.chunks.length} chunks · {inspectDoc.pageCount} pages · {inspectDoc.docVersionLabel || "v1"} ·{" "}
                    <span className="uppercase">{inspectDoc.fileType}</span>
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setInspectDoc(null)} className="p-1.5 rounded-md text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {loadingChunks ? (
                <div className="py-12 text-center text-[13.5px] text-zinc-500">Loading vector chunk metadata...</div>
              ) : (
                inspectDoc?.chunks.map((chunk) => (
                  <div
                    key={chunk.id}
                    className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-zinc-500 dark:text-zinc-400 font-mono">
                      <span>Chunk #{chunk.chunkIndex + 1} · Page {chunk.pageNumber}</span>
                      <span>~{chunk.tokenEstimate} tokens · {chunk.embeddingDim}-dim</span>
                    </div>
                    {chunk.sectionTitle && (
                      <div className="mt-1.5 text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-200">
                        {chunk.sectionTitle}
                      </div>
                    )}
                    <p className="mt-2 text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                      {chunk.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
