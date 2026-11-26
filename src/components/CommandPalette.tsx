"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CoverArt } from "./CoverArt";
import { Avatar } from "./Avatar";
import type { LogTarget } from "./LogSheet";

type LocalResults = {
  albums?: { id: string; title: string; artist_credit: string; first_release_date: string }[];
  artists?: { id: string; name: string; disambiguation: string }[];
  members?: { username: string; display_name: string }[];
};
type CatalogHit = { id: string; title: string; artist: string; year: string; type: string };

type Item =
  | { kind: "album"; id: string; title: string; sub: string; year: string; group: string }
  | { kind: "artist"; id: string; title: string; sub: string; group: string }
  | { kind: "member"; id: string; title: string; sub: string; group: string };

/** ⌘K search across Liner's catalog, members, and the wider MusicBrainz catalog. */
export function CommandPalette({ mode, onClose, onLog }: { mode: "go" | "log"; onClose: () => void; onLog: (t: LogTarget) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [local, setLocal] = useState<LocalResults>({});
  const [remote, setRemote] = useState<CatalogHit[]>([]);
  const [remoteState, setRemoteState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const onQueryChange = (value: string) => {
    setQ(value);
    setActive(0);
    if (value.trim().length < 2) {
      setLocal({});
      setRemote([]);
      setRemoteState("idle");
    }
  };

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t1 = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then(setLocal)
        .catch(() => {});
    }, 80);
    const t2 = setTimeout(() => {
      setRemoteState("loading");
      fetch(`/api/search?scope=remote&q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d) => {
          setRemote(d.catalog ?? []);
          setRemoteState(d.error ? "error" : "done");
        })
        .catch((e) => e.name !== "AbortError" && setRemoteState("error"));
    }, 350);
    return () => {
      ctrl.abort();
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const seen = new Set<string>();
    for (const a of local.albums ?? []) {
      seen.add(a.id);
      out.push({ kind: "album", id: a.id, title: a.title, sub: a.artist_credit, year: a.first_release_date.slice(0, 4), group: "On Liner" });
    }
    if (mode === "go") {
      for (const a of local.artists ?? []) out.push({ kind: "artist", id: a.id, title: a.name, sub: a.disambiguation || "Artist", group: "Artists" });
      for (const m of local.members ?? []) out.push({ kind: "member", id: m.username, title: m.display_name, sub: `@${m.username}`, group: "Members" });
    }
    for (const h of remote) {
      if (seen.has(h.id)) continue;
      out.push({ kind: "album", id: h.id, title: h.title, sub: h.artist, year: h.year, group: "From the catalog" });
    }
    return out;
  }, [local, remote, mode]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (item: Item) => {
    if (item.kind === "album") {
      if (mode === "log") return onLog({ id: item.id, title: item.title, artist: item.sub, year: item.year });
      router.push(`/album/${item.id}`);
    } else if (item.kind === "artist") router.push(`/artist/${item.id}`);
    else router.push(`/u/${item.id}`);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && items[active]) {
      e.preventDefault();
      choose(items[active]);
    }
  };

  let lastGroup = "";
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="palette" role="dialog" aria-modal="true" aria-label={mode === "log" ? "Log an album" : "Search"}>
        <div className="palette-input">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden className="faint">
            <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <input
            autoFocus
            value={q}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={mode === "log" ? "What did you listen to?" : "Search albums, artists and members"}
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls="palette-results"
            aria-activedescendant={items[active] ? `palette-item-${active}` : undefined}
          />
          <span className="kbd">esc</span>
        </div>
        <div className="palette-results" id="palette-results" role="listbox" ref={listRef}>
          {q.trim().length < 2 ? (
            <div className="palette-hint">
              {mode === "log" ? "Find the album you heard, then rate it." : "Type at least two letters. Anything on MusicBrainz can be found here."}
            </div>
          ) : null}
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={`${item.kind}-${item.id}-${item.group}`}>
                {header ? <div className="palette-group">{header}</div> : null}
                <button
                  id={`palette-item-${i}`}
                  data-index={i}
                  className="palette-item"
                  role="option"
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  {item.kind === "album" ? (
                    <CoverArt id={item.id} title={item.title} />
                  ) : item.kind === "member" ? (
                    <Avatar username={item.id} name={item.title} size={44} link={false} />
                  ) : (
                    <span className="avatar" style={{ width: 44, height: 44, background: "var(--bg-hover)", color: "var(--text-soft)", fontSize: 16 }} aria-hidden>
                      {item.title[0]}
                    </span>
                  )}
                  <span style={{ minWidth: 0 }}>
                    <span className="t" style={{ display: "block" }}>{item.title}</span>
                    <span className="s" style={{ display: "block" }}>{item.sub}</span>
                  </span>
                  <span className="faint small">{item.kind === "album" ? item.year : ""}</span>
                </button>
              </div>
            );
          })}
          {q.trim().length >= 2 && remoteState === "loading" ? <div className="palette-hint">Searching the wider catalog…</div> : null}
          {remoteState === "error" ? <div className="palette-hint">The music catalog isn’t responding right now. Showing Liner results only.</div> : null}
          {q.trim().length >= 2 && remoteState === "done" && items.length === 0 ? <div className="palette-hint">Nothing found for “{q.trim()}”.</div> : null}
        </div>
        <div className="palette-foot">
          <span>↑↓ to move</span>
          <span>↵ to {mode === "log" ? "log" : "open"}</span>
        </div>
      </div>
    </>
  );
}
