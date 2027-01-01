import { useCallback, useEffect, useState } from "react";
import { Menu } from "lucide-react";
import { AuthScreen } from "./components/AuthScreen.tsx";
import { ChatWorkspace } from "./components/ChatWorkspace.tsx";
import { DashboardView } from "./components/DashboardView.tsx";
import { DocumentsView } from "./components/DocumentsView.tsx";
import { KnowledgeGraphView } from "./components/KnowledgeGraphView.tsx";
import { ProjectMemoryView } from "./components/ProjectMemoryView.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { WorkflowsView } from "./components/WorkflowsView.tsx";
import { api, onUnauthorized, setAuthToken } from "./services/api.ts";
import type { ChatSession, DashboardOverview, DocumentItem, NavTab, User } from "./types/index.ts";

function getInitialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("nexus_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
  } catch {
    // ignore matchMedia errors
  }
  return "light";
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    try {
      localStorage.setItem("nexus_theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const clearWorkspaceState = useCallback(() => {
    setAuthToken(null);
    setUser(null);
    setDocuments([]);
    setSessions([]);
    setActiveSessionId(null);
    setOverview(null);
    setActiveTab("overview");
  }, []);

  useEffect(() => {
    onUnauthorized(() => clearWorkspaceState());
  }, [clearWorkspaceState]);

  const refreshDocuments = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const res = await api.documents.list();
      setDocuments(res.documents);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await api.chat.sessions();
      setSessions(res.sessions);
    } catch {
      // ignore transient refresh failure
    }
  }, []);

  const refreshOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const data = await api.dashboard.overview();
      setOverview(data);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const handleAuthenticated = useCallback(async (authedUser: User, token: string) => {
    setAuthToken(token);
    setUser(authedUser);
    setActiveTab("overview");
    await Promise.all([
      api.documents.list().then((r) => setDocuments(r.documents)).catch(() => {}),
      api.chat.sessions().then((r) => {
        setSessions(r.sessions);
        if (r.sessions.length > 0) setActiveSessionId(r.sessions[0].id);
      }).catch(() => {}),
      api.dashboard.overview().then(setOverview).catch(() => {}),
    ]);
  }, []);

  const handleLogout = async () => {
    try {
      await api.auth.logout();
    } catch {
      // proceed clearing local memory session
    }
    clearWorkspaceState();
  };

  const handleNewSession = () => {
    setActiveSessionId(null);
    setActiveTab("investigations");
  };

  const handleSelectSession = (id: string) => {
    setActiveSessionId(id);
    setActiveTab("investigations");
  };

  const handleDeleteSession = async (id: string) => {
    try {
      await api.chat.deleteSession(id);
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== id);
        if (activeSessionId === id) setActiveSessionId(next[0]?.id || null);
        return next;
      });
    } catch {
      // keep UI stable
    }
  };

  const handleDataChanged = useCallback(async () => {
    await refreshOverview().catch(() => {});
  }, [refreshOverview]);

  const handleDocumentsRefresh = useCallback(async () => {
    await Promise.all([refreshDocuments(), refreshOverview().catch(() => {})]);
  }, [refreshDocuments, refreshOverview]);

  if (!user) {
    return (
      <AuthScreen
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null;

  return (
    <div className="h-screen w-full flex overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab === "overview") refreshOverview().catch(() => {});
          if (tab === "documents") refreshDocuments().catch(() => {});
        }}
        user={user}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onLogout={handleLogout}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        <div className="lg:hidden h-12 px-4 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="p-1.5 -ml-1.5 rounded-md text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-[14px] font-bold tracking-tight">Pramana AI</span>
          <div className="w-8" aria-hidden="true" />
        </div>

        {activeTab === "overview" && (
          <DashboardView
            overview={overview}
            loading={loadingOverview}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === "documents" && (
          <DocumentsView
            documents={documents}
            loading={loadingDocs}
            userRole={user.role}
            onRefresh={handleDocumentsRefresh}
          />
        )}

        {activeTab === "investigations" && (
          <ChatWorkspace
            activeSession={activeSession}
            sessions={sessions}
            documents={documents}
            onSelectSession={handleSelectSession}
            onNewSession={handleNewSession}
            onDeleteSession={handleDeleteSession}
            onSessionCreated={(created) => {
              setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
              setActiveSessionId(created.id);
            }}
            onSessionsRefresh={() => {
              refreshSessions().catch(() => {});
            }}
            onOpenDocuments={() => setActiveTab("documents")}
            onDataChanged={() => {
              handleDataChanged().catch(() => {});
            }}
          />
        )}

        {activeTab === "graph" && (
          <KnowledgeGraphView
            documents={documents}
            userRole={user.role}
            onOpenDocuments={() => setActiveTab("documents")}
            onDataChanged={() => {
              handleDataChanged().catch(() => {});
            }}
          />
        )}

        {activeTab === "memory" && (
          <ProjectMemoryView
            userRole={user.role}
            onDataChanged={() => {
              handleDataChanged().catch(() => {});
            }}
          />
        )}

        {activeTab === "workflows" && (
          <WorkflowsView
            documents={documents}
            userRole={user.role}
            onDataChanged={() => {
              handleDataChanged().catch(() => {});
            }}
          />
        )}

        {activeTab === "settings" && (
          <SettingsView
            user={user}
            onUserOrgNameChanged={(nextName) => setUser((u) => (u ? { ...u, orgName: nextName } : u))}
          />
        )}
      </main>
    </div>
  );
}
