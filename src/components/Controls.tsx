"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "./AppProviders";
import type { LogTarget } from "./LogSheet";
import { deleteLog, markNotificationsRead, signOut, toggleFollow, toggleListItem, togglePin, toggleQueue, toggleReviewLike } from "@/lib/actions";
import { Avatar } from "./Avatar";

const HeartIcon = ({ filled, size = 15 }: { filled: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <path
      d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3.1 1.7-1.9 3.1-3.1 5.3-3.1 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
    />
  </svg>
);

/* ---------- Navigation ---------- */

export function NavLinks() {
  const path = usePathname();
  const link = (href: string, label: string) => (
    <Link href={href} aria-current={(href === "/" ? path === "/" : path.startsWith(href)) ? "page" : undefined}>
      {label}
    </Link>
  );
  return (
    <nav className="nav-links" aria-label="Main">
      {link("/", "Home")}
      {link("/discover", "Discover")}
      {link("/queue", "Queue")}
    </nav>
  );
}

export function SearchTrigger() {
  const { openSearch } = useApp();
  return (
    <button className="search-trigger" onClick={() => openSearch("go")} aria-label="Search">
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
        <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="search-label">Search music</span>
      <span className="kbd">⌘K</span>
    </button>
  );
}

export function LogTrigger() {
  const { openSearch } = useApp();
  return (
    <button className="btn btn-primary nav-log" onClick={() => openSearch("log")}>
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
      Log
    </button>
  );
}

const TAB_ICONS = {
  home: "M4 11l8-7 8 7v9a1 1 0 01-1 1h-5v-6h-4v6H5a1 1 0 01-1-1z",
  discover: "M12 3a9 9 0 100 18 9 9 0 000-18zm3.5 5.5l-2 5-5 2 2-5z",
  queue: "M4 6h16M4 12h16M4 18h10",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zm9 16l-4-4",
  profile: "M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0",
} as const;

/** Bottom tab bar on phones: the four places people go most, with Log in the middle. */
export function MobileTabBar({ username }: { username: string | null }) {
  const path = usePathname();
  const { openSearch } = useApp();
  const icon = (d: string) => (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  const tab = (href: string, label: string, d: string) => {
    const active = href === "/" ? path === "/" : path.startsWith(href);
    return (
      <Link href={href} className="tab" aria-current={active ? "page" : undefined}>
        {icon(d)}
        <span>{label}</span>
      </Link>
    );
  };
  return (
    <nav className="tabbar" aria-label="Main">
      {tab("/", "Home", TAB_ICONS.home)}
      {tab("/discover", "Discover", TAB_ICONS.discover)}
      {username ? (
        <button className="tab-log" onClick={() => openSearch("log")} aria-label="Log an album">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        </button>
      ) : (
        <button className="tab" onClick={() => openSearch("go")}>
          {icon(TAB_ICONS.search)}
          <span>Search</span>
        </button>
      )}
      {tab("/queue", "Queue", TAB_ICONS.queue)}
      {username ? tab(`/u/${username}`, "Profile", TAB_ICONS.profile) : tab("/signin", "Sign in", TAB_ICONS.profile)}
    </nav>
  );
}

export function UserMenu({ username, name, openReports }: { username: string; name: string; openReports?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className="icon-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account menu" style={{ padding: 0 }}>
        <Avatar username={username} name={name} size={34} link={false} />
      </button>
      {open ? (
        <div className="popover" style={{ right: 0 }} onClick={() => setOpen(false)}>
          <Link href={`/u/${username}`}>Profile</Link>
          <Link href={`/u/${username}/diary`}>Diary</Link>
          <Link href={`/u/${username}/lists`}>Lists</Link>
          <Link href="/queue">Listen later</Link>
          <Link href={`/u/${username}/stats`}>Your stats</Link>
          <Link href="/discover">Discover</Link>
          <Link href="/import">Import history</Link>
          <Link href="/settings">Privacy and safety</Link>
          {openReports !== undefined ? (
            <Link href="/mod">
              <span>Moderation</span>
              {openReports ? <span className="chip pill-accent" style={{ height: 22 }}>{openReports}</span> : null}
            </Link>
          ) : null}
          <hr />
          {/* A plain button, not a form: the menu closes on click, which would unmount a form before it submits */}
          <button type="button" onClick={() => void signOut()}>Sign out</button>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Album actions ---------- */

export function LogButton({ target, label, signedIn, quiet = false }: { target: LogTarget; label?: string; signedIn: boolean; quiet?: boolean }) {
  const { openLog } = useApp();
  const path = usePathname();
  if (!signedIn) {
    return (
      <Link className="btn btn-primary" href={`/signin?next=${encodeURIComponent(path)}`}>
        Sign in to log
      </Link>
    );
  }
  return (
    <button className={quiet ? "btn btn-sm" : "btn btn-primary"} onClick={() => openLog(target)}>
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
      {label ?? (target.hasLogged ? "Log again" : "Log")}
    </button>
  );
}

export function QueueButton({ albumId, queued, compact = false }: { albumId: string; queued: boolean; compact?: boolean }) {
  const [on, setOn] = useOptimistic(queued);
  const [, start] = useTransition();
  return (
    <button
      className={`btn ${compact ? "btn-sm" : ""} ${on ? "btn-on" : ""}`}
      aria-pressed={on}
      onClick={() =>
        start(async () => {
          setOn(!on);
          await toggleQueue(albumId);
        })
      }
    >
      {on ? "✓ In your queue" : "Listen later"}
    </button>
  );
}

export function PinButton({ albumId, pinned }: { albumId: string; pinned: boolean }) {
  const [on, setOn] = useOptimistic(pinned);
  const [, start] = useTransition();
  const { toast } = useApp();
  return (
    <button
      className={`btn ${on ? "btn-on" : ""}`}
      aria-pressed={on}
      onClick={() =>
        start(async () => {
          setOn(!on);
          const res = await togglePin(albumId);
          if (res.error) toast({ message: res.error });
        })
      }
    >
      {on ? "★ In your Top 5" : "Pin to Top 5"}
    </button>
  );
}

export function AddToList({ albumId, lists }: { albumId: string; lists: { id: number; title: string; has_album: number }[] }) {
  const [open, setOpen] = useState(false);
  const [, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        Add to list
      </button>
      {open ? (
        <div className="popover" style={{ left: 0 }}>
          {lists.map((l) => (
            <button key={l.id} onClick={() => start(() => toggleListItem(l.id, albumId))}>
              <span>{l.title}</span>
              <span className="faint">{l.has_album ? "✓" : ""}</span>
            </button>
          ))}
          {lists.length ? <hr /> : null}
          <Link href={`/lists/new?album=${albumId}`}>New list…</Link>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Social ---------- */

export function FollowButton({ userId, following, signedIn }: { userId: number; following: boolean; signedIn: boolean }) {
  const [on, setOn] = useOptimistic(following);
  const [, start] = useTransition();
  const path = usePathname();
  if (!signedIn) return <Link className="btn" href={`/signin?next=${encodeURIComponent(path)}`}>Follow</Link>;
  return (
    <button
      className={`btn ${on ? "" : "btn-primary"}`}
      onClick={() =>
        start(async () => {
          setOn(!on);
          await toggleFollow(userId);
        })
      }
    >
      {on ? "Following" : "Follow"}
    </button>
  );
}

export function ReviewLikeButton({ logId, liked, count, signedIn }: { logId: number; liked: boolean; count: number; signedIn: boolean }) {
  const [state, setState] = useOptimistic({ liked, count });
  const [, start] = useTransition();
  const label = `${state.count} ${state.count === 1 ? "like" : "likes"}`;
  if (!signedIn) {
    return (
      <span className="row" style={{ gap: 6 }}>
        <HeartIcon filled={false} size={14} /> {label}
      </span>
    );
  }
  return (
    <button
      className="row"
      style={{ gap: 6, border: "none", background: "none", padding: 0, color: state.liked ? "var(--accent-text)" : "inherit" }}
      aria-pressed={state.liked}
      onClick={() =>
        start(async () => {
          setState({ liked: !state.liked, count: state.count + (state.liked ? -1 : 1) });
          await toggleReviewLike(logId);
        })
      }
    >
      <HeartIcon filled={state.liked} size={14} /> {label}
    </button>
  );
}

export function RemoveFromList({ listId, albumId }: { listId: number; albumId: string }) {
  const [pending, start] = useTransition();
  return (
    <button className="btn btn-quiet btn-sm" style={{ paddingLeft: 0 }} disabled={pending} onClick={() => start(() => toggleListItem(listId, albumId))}>
      {pending ? "Removing…" : "Remove"}
    </button>
  );
}

export function DeleteLogButton({ logId }: { logId: number }) {
  const [pending, start] = useTransition();
  return (
    <button
      className="btn btn-quiet btn-sm"
      disabled={pending}
      onClick={() => {
        if (window.confirm("Delete this diary entry? This can't be undone.")) start(() => deleteLog(logId));
      }}
    >
      {pending ? "Deleting…" : "Delete entry"}
    </button>
  );
}

/** Marks notifications read once the page has been seen, which clears the bell's count. */
export function MarkNotificationsRead({ hasUnread }: { hasUnread: boolean }) {
  useEffect(() => {
    if (hasUnread) void markNotificationsRead();
  }, [hasUnread]);
  return null;
}
