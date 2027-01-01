import React, { useState } from "react";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { api } from "../services/api.ts";
import type { User } from "../types/index.ts";
import authArchitectureCover from "../assets/images/auth_architecture_cover_1798635671561.jpg";

interface AuthScreenProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onAuthenticated: (user: User, token: string) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  theme,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [fullName, setFullName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result =
        mode === "register"
          ? await api.auth.register({
              fullName,
              email,
              password,
              organizationName: organizationName.trim() || undefined,
              inviteToken: inviteToken.trim() || undefined,
            })
          : await api.auth.login({ email, password });
      onAuthenticated(result.user, result.token);
    } catch (err: any) {
      setError(err?.message || "Unable to complete authentication.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      <div className="lg:col-span-6 flex flex-col justify-between px-6 sm:px-12 lg:px-16 py-8">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-blue-600 dark:text-blue-500 shrink-0"
            >
              <rect x="2" y="2" width="20" height="20" rx="5" stroke="currentColor" strokeWidth="2" />
              <path d="M9 16.5V7.5H13.5C15.1569 7.5 16.5 8.84315 16.5 10.5C16.5 12.1569 15.1569 13.5 13.5 13.5H9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-[17px] font-bold tracking-tight whitespace-nowrap">
              Pramana AI
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="p-2 rounded-lg text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="w-full max-w-[400px] mx-auto py-10">
          <h1 className="text-[28px] sm:text-[32px] leading-[1.15] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            {mode === "login"
              ? "Sign in to Pramana AI"
              : "Create your organization"}
          </h1>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
            Your organization's knowledge, connected and intelligent.
          </p>

          <div className="mt-7 grid grid-cols-2 p-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === "login"
                  ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === "register"
                  ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            {mode === "register" && (
              <>
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                  >
                    Full name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    autoComplete="name"
                    className="w-full h-10 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[14px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-blue-600 dark:focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="auth-org"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Organization (optional)
                    </label>
                    <input
                      id="auth-org"
                      type="text"
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      placeholder="Acme Engineering"
                      className="w-full h-10 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13.5px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-blue-600 dark:focus:border-blue-500 transition-colors"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="auth-invite"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Invite token (optional)
                    </label>
                    <input
                      id="auth-invite"
                      type="text"
                      value={inviteToken}
                      onChange={(e) => setInviteToken(e.target.value)}
                      placeholder="Join existing org"
                      className="w-full h-10 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[13.5px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-blue-600 dark:focus:border-blue-500 transition-colors"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Work email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                autoComplete="email"
                className="w-full h-10 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[14px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-blue-600 dark:focus:border-blue-500 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === "register" ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "Minimum 8 characters" : "Enter password"}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                className="w-full h-10 px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[14px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:border-blue-600 dark:focus:border-blue-500 transition-colors"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-[13px] text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>
                {submitting
                  ? mode === "login"
                    ? "Signing in..."
                    : "Creating account..."
                  : mode === "login"
                  ? "Sign in"
                  : "Create account"}
              </span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <p className="mt-5 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Secured with per-user salted scrypt hashing, JWT session tokens kept in memory, and organization-level access isolation.
          </p>
        </div>

        <div className="text-xs text-zinc-500 flex items-center gap-2">
          <span>Enterprise Knowledge Intelligence Platform</span>
          <span aria-hidden="true">·</span>
          <span>RBAC & Evidence Engine</span>
        </div>
      </div>

      <div className="hidden lg:block lg:col-span-6 relative overflow-hidden bg-zinc-900 min-h-screen">
        <img
          src={authArchitectureCover}
          alt="Minimalist architectural concrete and glass library atrium"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/90 via-zinc-950/40 to-zinc-950/15" />

        <div className="relative z-10 h-full flex flex-col justify-end p-12 text-zinc-100">
          <div className="max-w-lg">
            <h2 className="text-[28px] leading-[1.2] font-semibold tracking-tight text-white">
              Transform scattered documentation into connected intelligence.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-zinc-200/90">
              Upload documents, explore interactive entity relationships, run grounded investigations with inline citations, preserve decisions in Project Memory, and turn knowledge into reviewed workflows.
            </p>
            <div className="mt-8 pt-6 border-t border-white/20 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-zinc-200/90">
              <span>Knowledge Base</span>
              <span aria-hidden="true">·</span>
              <span>Knowledge Graph</span>
              <span aria-hidden="true">·</span>
              <span>Project Memory</span>
              <span aria-hidden="true">·</span>
              <span>Workflows</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
