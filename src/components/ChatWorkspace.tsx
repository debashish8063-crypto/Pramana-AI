import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Eraser,
  FileText,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "../services/api.ts";
import type { ChatMessage, ChatSession, CitationReference, DocumentItem } from "../types/index.ts";
import { MarkdownMessage } from "./MarkdownMessage.tsx";

interface ChatWorkspaceProps {
  activeSession: ChatSession | null;
  sessions: ChatSession[];
  documents: DocumentItem[];
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => void;
  onSessionCreated: (session: ChatSession) => void;
  onSessionsRefresh: () => void;
  onOpenDocuments: () => void;
  onDataChanged: () => void;
}

const SUGGESTED_PROMPTS = [
  "Summarize the main technical decisions and key rationale across our documents",
  "Which services depend on PostgreSQL according to our docs?",
  "Compare authentication and timeout rules across the API specifications",
  "Why was PostgreSQL selected over MongoDB and DynamoDB in ADR-014?",
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  activeSession,
  sessions,
  documents,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onSessionCreated,
  onSessionsRefresh,
  onOpenDocuments,
  onDataChanged,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [scopeId, setScopeId] = useState<string>("");
  const [citationsOpen, setCitationsOpen] = useState(true);
  const [selectedCitations, setSelectedCitations] = useState<CitationReference[]>([]);
  const [activeCitationNum, setActiveCitationNum] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const readyDocs = documents.filter((d) => d.status === "ready");

  useEffect(() => {
    setScopeId(activeSession?.documentScopeId || "");
    setConfirmClear(false);
    setError(null);

    if (!activeSession) {
      setMessages([]);
      setSelectedCitations([]);
      setActiveCitationNum(null);
      return;
    }

    let cancelled = false;
    setLoadingMessages(true);
    api.chat
      .messages(activeSession.id)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        const lastWithCitations = [...res.messages]
          .reverse()
          .find((m) => m.role === "assistant" && m.citations.length > 0);
        setSelectedCitations(lastWithCitations?.citations || []);
        setActiveCitationNum(null);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || "Failed to load investigation history.");
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSession?.id]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: streaming ? "auto" : "smooth",
    });
  }, [messages.length, streamingText, streaming]);

  const handleScopeChange = async (newScopeId: string) => {
    setScopeId(newScopeId);
    if (activeSession) {
      try {
        await api.chat.updateSession(activeSession.id, { documentScopeId: newScopeId || null });
        onSessionsRefresh();
      } catch (err: any) {
        setError(err?.message || "Failed to update document scope.");
      }
    }
  };

  const handleSubmit = async (rawQuestion?: string) => {
    const question = (rawQuestion ?? input).trim();
    if (!question || streaming) return;

    setError(null);
    setInput("");
    setStreaming(true);
    setStreamingText("");
    setActiveCitationNum(null);

    const optimisticUserMsg: ChatMessage = {
      id: `temp-user-${Date.now()}`,
      sessionId: activeSession?.id || "pending",
      role: "user",
      content: question,
      citations: [],
      retrievalMs: 0,
      generationMs: 0,
      totalMs: 0,
      grounded: true,
      model: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    const controller = new AbortController();
    abortRef.current = controller;
    let resolvedSessionId = activeSession?.id;

    try {
      await api.chat.askStream({
        sessionId: resolvedSessionId,
        question,
        documentScopeId: scopeId || null,
        signal: controller.signal,
        onSession: (sid) => {
          if (!resolvedSessionId) {
            resolvedSessionId = sid;
            const now = new Date().toISOString();
            onSessionCreated({
              id: sid,
              title: question.length > 56 ? `${question.slice(0, 56).trim()}…` : question,
              documentScopeId: scopeId || null,
              createdAt: now,
              updatedAt: now,
              messageCount: 1,
            });
          }
        },
        onDelta: (chunk) => setStreamingText((prev) => prev + chunk),
        onDone: (payload) => {
          const assistantMsg: ChatMessage = {
            id: `asst-${Date.now()}`,
            sessionId: payload.sessionId,
            role: "assistant",
            content: payload.answer,
            citations: payload.citations,
            relatedEntities: payload.relatedEntities || [],
            uncertaintyWarning: payload.uncertaintyWarning || null,
            retrievalMs: payload.retrievalMs,
            generationMs: payload.generationMs,
            totalMs: payload.totalMs,
            grounded: payload.grounded,
            model: payload.model,
            createdAt: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, assistantMsg]);
          setStreamingText("");
          setSelectedCitations(payload.citations);
          if (payload.citations.length > 0) setCitationsOpen(true);
          onSessionsRefresh();
          onDataChanged();
        },
      });
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setError(err?.message || "Failed to generate an answer.");
      }
      setStreamingText("");
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleClearConversation = async () => {
    if (!activeSession) {
      setMessages([]);
      setSelectedCitations([]);
      return;
    }
    try {
      await api.chat.clearSession(activeSession.id);
      setMessages([]);
      setSelectedCitations([]);
      setActiveCitationNum(null);
      setConfirmClear(false);
      onSessionsRefresh();
    } catch (err: any) {
      setError(err?.message || "Failed to clear investigation.");
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCitationJump = (msgCitations: CitationReference[], num: number) => {
    setSelectedCitations(msgCitations);
    setActiveCitationNum(num);
    setCitationsOpen(true);
  };

  return (
    <div className="flex flex-1 min-h-0 h-full overflow-hidden">
      {/* Compact Investigations History Rail */}
      <aside className="hidden md:flex flex-col w-[224px] border-r border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950 shrink-0">
        <div className="h-14 px-3.5 border-b border-zinc-200 dark:border-zinc-800/90 flex items-center justify-between">
          <span className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-200">
            Threads
          </span>
          <button
            type="button"
            onClick={onNewSession}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {sessions.length === 0 ? (
            <p className="px-2 py-4 text-[12px] text-zinc-500">
              No saved investigations yet.
            </p>
          ) : (
            sessions.map((s) => {
              const selected = activeSession?.id === s.id;
              return (
                <div
                  key={s.id}
                  className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 ${
                    selected
                      ? "bg-zinc-100 dark:bg-zinc-800/80 text-zinc-900 dark:text-zinc-50"
                      : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSession(s.id)}
                    className="flex-1 min-w-0 text-left text-[12.5px] truncate cursor-pointer"
                    title={s.title}
                  >
                    {s.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSession(s.id)}
                    aria-label={`Delete ${s.title}`}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main conversation column */}
      <div className="flex-1 min-w-0 flex flex-col bg-zinc-50 dark:bg-zinc-950">
        <div className="h-14 px-4 sm:px-6 border-b border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950 flex items-center justify-between gap-3 shrink-0">
          <h1 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50 truncate">
            {activeSession?.title || "Investigations"}
          </h1>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Document search scope"
              value={scopeId}
              onChange={(e) => handleScopeChange(e.target.value)}
              className="hidden sm:block h-8 max-w-[200px] px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-[12px] text-zinc-700 dark:text-zinc-300 truncate cursor-pointer"
            >
              <option value="">All documents ({readyDocs.length})</option>
              {readyDocs.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.title}
                </option>
              ))}
            </select>

            {messages.length > 0 &&
              (confirmClear ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleClearConversation}
                    className="h-8 px-2.5 rounded-md bg-red-600 text-white text-[12px] font-medium cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="h-8 px-2 rounded-md text-[12px] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12.5px] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Clear</span>
                </button>
              ))}

            <button
              type="button"
              onClick={() => setCitationsOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-[12.5px] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer whitespace-nowrap"
            >
              {citationsOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                Sources{selectedCitations.length > 0 ? ` (${selectedCitations.length})` : ""}
              </span>
            </button>
          </div>
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto">
            {loadingMessages ? (
              <div className="space-y-4 py-8">
                <div className="h-12 w-2/3 ml-auto rounded-lg bg-zinc-200/70 dark:bg-zinc-800/60" />
                <div className="h-28 w-full rounded-lg bg-zinc-200/50 dark:bg-zinc-800/40" />
              </div>
            ) : messages.length === 0 && !streaming ? (
              <div className="py-10 sm:py-14">
                <h2 className="text-[24px] sm:text-[26px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                  Investigate across connected knowledge
                </h2>
                <p className="mt-2 text-[14.5px] text-zinc-600 dark:text-zinc-400 max-w-xl leading-relaxed">
                  Answers pass through hybrid retrieval, version-tracked citations, and Knowledge Graph entity lookup.
                </p>

                {readyDocs.length === 0 ? (
                  <div className="mt-8 p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60">
                    <p className="text-[14px] font-medium text-zinc-900 dark:text-zinc-100">
                      No indexed documents yet
                    </p>
                    <p className="mt-1 text-[13.5px] text-zinc-600 dark:text-zinc-400">
                      Upload documents or load the sample engineering corpus in Knowledge Base to start investigating.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenDocuments}
                      className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Open Knowledge Base</span>
                    </button>
                  </div>
                ) : (
                  <div className="mt-8 grid sm:grid-cols-2 gap-3">
                    {SUGGESTED_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSubmit(prompt)}
                        className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700 text-[13.5px] text-zinc-700 dark:text-zinc-300 leading-snug transition-colors cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-6 pb-6">
                {messages.map((msg) => {
                  if (msg.role === "user") {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[85%] px-4 py-2.5 rounded-2xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[14px] leading-relaxed">
                          {msg.content}
                        </div>
                      </div>
                    );
                  }

                  const citedList = msg.citations.filter((c) => c.citedInAnswer);
                  const entities = msg.relatedEntities || [];

                  return (
                    <div key={msg.id} className="space-y-2.5">
                      <div className="flex items-center gap-2 text-[12px] font-medium text-zinc-500 dark:text-zinc-400">
                        <span className="text-zinc-900 dark:text-zinc-100 font-semibold">Pramana AI</span>
                        <span aria-hidden="true">·</span>
                        <span>{msg.grounded ? "Evidence-grounded answer" : "Insufficient context"}</span>
                      </div>

                      {msg.uncertaintyWarning && (
                        <div className="px-4 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/70 dark:bg-zinc-900 text-[12.5px] text-zinc-700 dark:text-zinc-300 flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-zinc-500 shrink-0" />
                          <span>{msg.uncertaintyWarning}</span>
                        </div>
                      )}

                      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-5 py-4">
                        <MarkdownMessage
                          content={msg.content}
                          availableCitations={msg.citations.map((c) => c.citationNumber)}
                          onCitationClick={(num) => handleCitationJump(msg.citations, num)}
                        />

                        {entities.length > 0 && (
                          <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center gap-2 flex-wrap text-[12px] text-zinc-600 dark:text-zinc-400">
                            <Network className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">Connected entities:</span>
                            <span>{entities.map((e) => `${e.name} (${e.entityType})`).join(" · ")}</span>
                          </div>
                        )}

                        <div className="mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-[12px] text-zinc-500 dark:text-zinc-400">
                          <div className="flex flex-wrap items-center gap-2 font-mono">
                            {msg.totalMs > 0 && <span>{msg.totalMs} ms</span>}
                            {msg.retrievalMs > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{msg.retrievalMs} ms retrieval</span>
                              </>
                            )}
                            {msg.citations.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedCitations(msg.citations);
                                    setCitationsOpen(true);
                                  }}
                                  className="text-blue-600 dark:text-blue-400 hover:underline font-sans font-medium cursor-pointer"
                                >
                                  {citedList.length || msg.citations.length} source
                                  {(citedList.length || msg.citations.length) === 1 ? "" : "s"}
                                </button>
                              </>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 text-[12px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {streaming && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-[12px] font-medium text-zinc-500 dark:text-zinc-400">
                      <span className="text-zinc-900 dark:text-zinc-100 font-semibold">Pramana AI</span>
                      <span aria-hidden="true">·</span>
                      <span>{streamingText ? "Streaming response" : "Retrieving evidence from Knowledge Base..."}</span>
                    </div>
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 px-5 py-4">
                      {streamingText ? (
                        <MarkdownMessage content={streamingText} />
                      ) : (
                        <div className="space-y-2 py-1">
                          <div className="h-3.5 w-3/4 rounded bg-zinc-200 dark:bg-zinc-800" />
                          <div className="h-3.5 w-1/2 rounded bg-zinc-200 dark:bg-zinc-800" />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="px-4 sm:px-6 pb-5 pt-3 border-t border-zinc-200 dark:border-zinc-800/90 bg-zinc-50 dark:bg-zinc-950 shrink-0">
          <div className="max-w-3xl mx-auto">
            {error && (
              <div
                role="alert"
                className="mb-3 px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-[13px] text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit();
              }}
              className="flex items-end gap-2 p-2 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 focus-within:border-blue-600 dark:focus-within:border-blue-500 transition-colors"
            >
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="Ask a question across your workspace documents..."
                className="flex-1 resize-none max-h-36 min-h-[38px] px-2 py-2 bg-transparent text-[14px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="h-9 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  aria-label="Send question"
                  className="h-9 w-9 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-700 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </form>
            <p className="mt-2 text-[11.5px] text-zinc-500 flex items-center justify-between gap-2">
              <span>Enter to send · Shift+Enter for new line</span>
              <span>Version-tracked inline citations</span>
            </p>
          </div>
        </div>
      </div>

      {/* Right Source Citations panel */}
      {citationsOpen && (
        <aside className="hidden xl:flex flex-col w-[330px] border-l border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950 shrink-0">
          <div className="h-14 px-4 border-b border-zinc-200 dark:border-zinc-800/90 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-50">
              <BookOpen className="w-4 h-4 text-zinc-500" />
              <span>Evidence & Citations</span>
            </div>
            <span className="text-[12px] font-mono text-zinc-500">{selectedCitations.length}</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {selectedCitations.length === 0 ? (
              <div className="py-10 text-center">
                <FileText className="w-6 h-6 text-zinc-400 mx-auto mb-2" />
                <p className="text-[13px] font-medium text-zinc-700 dark:text-zinc-300">No active citations</p>
                <p className="mt-1 text-[12.5px] text-zinc-500 leading-relaxed">
                  Retrieved excerpts, version labels, and relevance scores appear here.
                </p>
              </div>
            ) : (
              selectedCitations.map((cit) => {
                const isHighlighted = activeCitationNum === cit.citationNumber;
                return (
                  <div
                    key={cit.chunkId}
                    onClick={() => setActiveCitationNum(cit.citationNumber)}
                    className={`p-3.5 rounded-lg border transition-colors cursor-pointer ${
                      isHighlighted
                        ? "border-blue-500 bg-blue-50/40 dark:bg-blue-950/25"
                        : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 hover:border-zinc-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                        [{cit.citationNumber}] {cit.documentTitle}
                      </span>
                      <span className="font-mono text-[11.5px] text-zinc-600 dark:text-zinc-400 shrink-0 tabular-nums">
                        {(cit.score * 100).toFixed(0)}%
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
                      <span>{cit.docVersionLabel || `v${cit.versionNumber || 1}`}</span>
                      <span aria-hidden="true">·</span>
                      <span>Page {cit.pageNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>Chunk {cit.chunkIndex + 1}</span>
                      {cit.citedInAnswer && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-600 dark:text-blue-400 font-medium">Cited</span>
                        </>
                      )}
                    </div>

                    {cit.sectionTitle && (
                      <div className="mt-1.5 text-[11.5px] font-medium text-zinc-600 dark:text-zinc-300 truncate">
                        {cit.sectionTitle}
                      </div>
                    )}

                    <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-300 whitespace-pre-wrap line-clamp-6">
                      {cit.excerpt}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
