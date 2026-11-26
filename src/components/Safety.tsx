"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useApp } from "./AppProviders";
import { moderate, restore, submitReport, toggleBlock, toggleMute, type ModAction } from "@/lib/actions";
import { REPORT_REASONS, RESPONSE_HOURS, type TargetType } from "@/lib/safety";

type Author = { id: number; username: string; name: string };
type Target = { type: TargetType; id: number };

const NOUN: Record<TargetType, string> = { review: "review", comment: "comment", list: "list", member: "profile" };

/** The “…” menu on a review, comment, list or profile: report it, or mute or block its author. */
export function SafetyMenu({
  target,
  author,
  muted = false,
  blocked = false,
}: {
  target: Target;
  author: Author;
  muted?: boolean;
  blocked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [state, setState] = useState({ muted, blocked });
  const [, start] = useTransition();
  const { toast } = useApp();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);

  const mute = () =>
    start(async () => {
      const res = await toggleMute(author.id);
      setState((s) => ({ ...s, muted: res.muted }));
      toast({ message: res.muted ? `Muted @${author.username}. You won’t see their activity.` : `Unmuted @${author.username}.` });
    });

  const block = () => {
    if (!state.blocked && !window.confirm(`Block @${author.username}? Neither of you will see the other’s reviews, follow, like or comment. They won’t be told.`)) return;
    start(async () => {
      const res = await toggleBlock(author.id);
      setState((s) => ({ ...s, blocked: res.blocked }));
      toast({ message: res.blocked ? `Blocked @${author.username}.` : `Unblocked @${author.username}.` });
    });
  };

  return (
    <div ref={ref} style={{ position: "relative", display: "inline-flex" }}>
      <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label="More options" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
          <circle cx="5" cy="12" r="1.8" fill="currentColor" />
          <circle cx="12" cy="12" r="1.8" fill="currentColor" />
          <circle cx="19" cy="12" r="1.8" fill="currentColor" />
        </svg>
      </button>
      {open ? (
        <div className="popover" style={{ right: 0 }} onClick={() => setOpen(false)}>
          <button onClick={() => setReporting(true)}>Report {NOUN[target.type]}…</button>
          <hr />
          <button onClick={mute}>{state.muted ? "Unmute" : "Mute"} @{author.username}</button>
          <button onClick={block} style={{ color: state.blocked ? undefined : "var(--accent-text)" }}>
            {state.blocked ? "Unblock" : "Block"} @{author.username}
          </button>
        </div>
      ) : null}
      {reporting ? <ReportDialog target={target} onClose={() => setReporting(false)} /> : null}
    </div>
  );
}

export function ReportDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useApp();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const send = () =>
    start(async () => {
      setError(null);
      const res = await submitReport({ targetType: target.type, targetId: target.id, reason, details });
      if (!res.ok) return setError(res.error);
      onClose();
      toast({ message: `Thanks. A moderator will review this within ${RESPONSE_HOURS} hours.`, href: "/guidelines", linkText: "Guidelines" });
    });

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="report-title">
        <div className="eyebrow">Report</div>
        <h2 id="report-title" className="sheet-title" style={{ margin: "6px 0 6px" }}>What’s wrong with this {NOUN[target.type]}?</h2>
        <p className="soft small" style={{ margin: "0 0 16px" }}>Reports are private. The author isn’t told who reported them.</p>
        <div role="radiogroup" aria-labelledby="report-title" style={{ display: "flex", flexDirection: "column" }}>
          {REPORT_REASONS.map((r) => (
            <label key={r} className="check" style={{ padding: "10px 0", borderTop: "1px solid var(--line)", color: "var(--text)" }}>
              <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
              {r}
            </label>
          ))}
        </div>
        <textarea
          className="textarea"
          style={{ marginTop: 12, minHeight: 80 }}
          placeholder={reason === "Something else" ? "Tell us what’s wrong (required)" : "Anything else we should know? (optional)"}
          value={details}
          maxLength={1000}
          onChange={(e) => setDetails(e.target.value)}
        />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={!reason || pending}>{pending ? "Sending…" : "Send report"}</button>
        </div>
      </div>
    </>
  );
}

/** Unblock or unmute from the settings page or a blocked profile. */
export function UndoRelationship({ userId, kind }: { userId: number; kind: "block" | "mute" }) {
  const [pending, start] = useTransition();
  return (
    <button className="btn btn-sm" disabled={pending} onClick={() => start(() => void (kind === "block" ? toggleBlock(userId) : toggleMute(userId)))}>
      {pending ? "…" : kind === "block" ? "Unblock" : "Unmute"}
    </button>
  );
}

/** A moderator's decision on one reported item. */
export function ModActions({ targetType, targetId, canHide, canSuspend }: { targetType: TargetType; targetId: number; canHide: boolean; canSuspend: boolean }) {
  const [pending, start] = useTransition();
  const act = (action: ModAction) => {
    if (action === "suspend" && !window.confirm("Suspend this member? They’ll be signed out and their profile and reviews will be hidden.")) return;
    start(() => moderate(targetType, targetId, action));
  };
  return (
    <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
      {canHide ? <button className="btn btn-sm btn-primary" disabled={pending} onClick={() => act("hide")}>Hide {NOUN[targetType]}</button> : null}
      {canSuspend ? <button className="btn btn-sm" disabled={pending} onClick={() => act("suspend")}>Suspend author</button> : null}
      <button className="btn btn-sm btn-quiet" disabled={pending} onClick={() => act("dismiss")}>No violation</button>
    </div>
  );
}

export function RestoreButton({ targetType, targetId }: { targetType: TargetType; targetId: number }) {
  const [pending, start] = useTransition();
  return (
    <button className="btn btn-sm btn-quiet" disabled={pending} onClick={() => start(() => restore(targetType, targetId))}>
      {pending ? "Restoring…" : "Undo"}
    </button>
  );
}
