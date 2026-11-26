"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { LogSheet, type LogTarget } from "./LogSheet";
import { CommandPalette } from "./CommandPalette";

type Toast = { message: string; href?: string; linkText?: string };

type AppContext = {
  openLog: (target: LogTarget) => void;
  openSearch: (mode?: "go" | "log") => void;
  toast: (t: Toast) => void;
};

const Ctx = createContext<AppContext | null>(null);

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp must be used inside AppProviders");
  return ctx;
}

/** Global UI: the quick-log sheet, the ⌘K search palette and toasts. */
export function AppProviders({ children }: { children: ReactNode }) {
  const [logTarget, setLogTarget] = useState<LogTarget | null>(null);
  const [search, setSearch] = useState<"go" | "log" | null>(null);
  const [toastState, setToast] = useState<Toast | null>(null);

  const openLog = useCallback((t: LogTarget) => {
    setSearch(null);
    setLogTarget(t);
  }, []);
  const openSearch = useCallback((mode: "go" | "log" = "go") => setSearch(mode), []);
  const toast = useCallback((t: Toast) => setToast(t), []);

  useEffect(() => {
    if (!toastState) return;
    const id = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(id);
  }, [toastState]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch((s) => (s ? null : "go"));
      } else if (e.key === "/" && !typing && !logTarget) {
        e.preventDefault();
        setSearch("go");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [logTarget]);

  return (
    <Ctx.Provider value={{ openLog, openSearch, toast }}>
      {children}
      {search ? <CommandPalette mode={search} onClose={() => setSearch(null)} onLog={openLog} /> : null}
      {logTarget ? (
        <LogSheet
          key={logTarget.id}
          target={logTarget}
          onClose={() => setLogTarget(null)}
          onSaved={(t) => {
            setLogTarget(null);
            setToast(t);
          }}
        />
      ) : null}
      {toastState ? (
        <div className="toast" role="status">
          <span>{toastState.message}</span>
          {toastState.href ? <Link href={toastState.href} onClick={() => setToast(null)}>{toastState.linkText ?? "View"}</Link> : null}
        </div>
      ) : null}
    </Ctx.Provider>
  );
}
