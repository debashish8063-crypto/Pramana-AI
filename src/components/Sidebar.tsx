import React from "react";
import {
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  Network,
  Settings,
  Sun,
  Workflow,
  X,
} from "lucide-react";
import type { NavTab, User } from "../types/index.ts";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: User;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onLogout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}> = [
  {
    label: "Workspace",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard },
      { id: "documents", label: "Knowledge Base", icon: FileText },
      { id: "investigations", label: "Investigations", icon: MessageSquare },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { id: "graph", label: "Knowledge Graph", icon: Network },
      { id: "memory", label: "Project Memory", icon: History },
      { id: "workflows", label: "Workflows", icon: Workflow },
    ],
  },
  {
    label: "Administration",
    items: [{ id: "settings", label: "Settings", icon: Settings }],
  },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  user,
  theme,
  onToggleTheme,
  onLogout,
  mobileOpen,
  onCloseMobile,
}) => {
  const initials = user.fullName
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const sidebarContent = (
    <div className="flex flex-col h-full w-[248px] bg-white dark:bg-zinc-950 border-r border-zinc-200 dark:border-zinc-800/90">
      {/* Brand Header */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/90 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectTab("overview");
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-blue-600 dark:text-blue-500 shrink-0"
          >
            <rect x="2" y="2" width="20" height="20" rx="5" stroke="currentColor" strokeWidth="2.2" />
            <path d="M9 16.5V7.5H13.5C15.1569 7.5 16.5 8.84315 16.5 10.5C16.5 12.1569 15.1569 13.5 13.5 13.5H9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="min-w-0">
            <div className="text-[14.5px] font-bold tracking-tight text-zinc-900 dark:text-zinc-50 leading-none">
              Pramana AI
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
              {user.orgName}
            </div>
          </div>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-md text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Focused 7-item Navigation */}
      <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-1">
            <div className="px-2.5 pb-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
              {group.label}
            </div>
            {group.items.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSelectTab(id);
                    onCloseMobile();
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 h-9 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-50"
                      : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? "text-blue-600 dark:text-blue-400" : "text-zinc-400 dark:text-zinc-500"
                    }`}
                  />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Account Footer */}
      <div className="p-3 border-t border-zinc-200 dark:border-zinc-800/90 space-y-2.5 shrink-0">
        <div className="flex items-center gap-2.5 px-1.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-[11.5px] font-semibold flex items-center justify-center shrink-0">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100 truncate">
              {user.fullName}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              <span className="capitalize">{user.role}</span> · {user.email}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex-1 flex items-center justify-center gap-1.5 h-8 rounded-md text-[12px] font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors cursor-pointer whitespace-nowrap"
          >
            {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex-1 flex items-center justify-center gap-1.5 h-8 rounded-md text-[12px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block h-screen sticky top-0 shrink-0">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-zinc-950/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
};
