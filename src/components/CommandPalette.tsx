"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CoverArt } from "./CoverArt";
import { Avatar } from "./Avatar";
import type { LogTarget } from "./LogSheet";
import { loadPopularIndex, searchPopular, type PopularIndex } from "@/lib/browser-search";
import { normalize } from "@/lib/match";
import { EMPTY_RESULTS, confident, type AlbumHit, type ArtistHit, type CatalogResults } from "@/lib/rank";

type Members = { username: string; display_name: string }[];
/** Liner's own catalog from the server, ranked the same way, plus members. */
type LocalResults = CatalogResults & { members: Members };

const asCatalog = (d: Partial<CatalogResults> | undefined): CatalogResults => ({
  artists: d?.artists ?? [],
  artistAlbums: d?.artistAlbums ?? null,
  albums: d?.albums ?? [],
  lead: d?.lead ?? "albums",
});
const hasAny = (r: CatalogResults | null | undefined): r is CatalogResults => !!r && (r.artists.length > 0 || r.albums.length > 0 || !!r.artistAlbums);

type Item =
  | { kind: "album"; id: string; title: string; sub: string; year: string; group: string }
  | { kind: "artist"; id: string; title: string; sub: string; group: string }
  | { kind: "member"; id: string; title: string; sub: string; group: string }
  | { kind: "more"; id: string; title: string; sub: string; group: string };

/**
 * ⌘K search. Three sources, fastest first:
 * 1. The popular-music index, downloaded once and searched in the browser on every keystroke.
 * 2. Liner's server: members and rarer albums in Liner's catalog, added below without reshuffling.
 * 3. All of MusicBrainz: slow, so it runs only when 1 and 2 have no good answer, or when asked.
 * Every answer is kept while the box is open, so deleting a letter or retyping is instant.
 */
export function CommandPalette({ mode, onClose, onLog }: { mode: "go" | "log"; onClose: () => void; onLog: (t: LogTarget) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [index, setIndex] = useState<PopularIndex | null>(null);
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState(0);
  // Answers by search term, kept while the box is open; null means that request failed
  const [localCache, setLocalCache] = useState<ReadonlyMap<string, LocalResults | null>>(new Map());
  const [remoteCache, setRemoteCache] = useState<ReadonlyMap<string, CatalogResults | null>>(new Map());
  // Terms already answered, so the effects don't ask twice (read only inside effects)
  const answeredTerms = useRef({ local: new Set<string>(), remote: new Set<string>() });
  const listRef = useRef<HTMLDivElement>(null);

  const term = q.trim();
  const nq = normalize(term);
  const searching = nq.length >= 2;

  useEffect(() => {
    let live = true;
    void loadPopularIndex().then((i) => live && setIndex(i));
    return () => {
      live = false;
    };
  }, []);

  const onQueryChange = (value: string) => {
    setQ(value);
    setActive(0);
  };

  // 1. Instant, in the browser
  // React Compiler memoizes this, so it reruns only when the index or the search changes
  const instant = index && searching ? searchPopular(index, term) : null;

  // 2. Liner's server, a moment after typing pauses
  useEffect(() => {
    if (!searching || answeredTerms.current.local.has(term)) return;
    const ctrl = new AbortController();
    const save = (value: LocalResults | null) => {
      answeredTerms.current.local.add(term);
      setLocalCache((m) => new Map(m).set(term, value));
    };
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d: Partial<LocalResults>) => save({ ...asCatalog(d), members: d.members ?? [] }))
        .catch((e) => e.name !== "AbortError" && save(null));
    }, 120);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [term, searching]);

  // 3. MusicBrainz, only when there's no good answer yet or the person asked
  const localHit = localCache.get(term); // undefined while waiting
  const remoteHit = remoteCache.get(term);
  const baseline = hasAny(instant) ? instant : hasAny(localHit) ? localHit : null;
  const baselineKnown = !!index || localHit !== undefined;
  const answered = !!baseline && confident(baseline, nq);
  const wantRemote = searching && remoteHit === undefined && (asked.has(term) || (baselineKnown && !answered));

  useEffect(() => {
    if (!wantRemote || answeredTerms.current.remote.has(term)) return;
    const ctrl = new AbortController();
    const save = (value: CatalogResults | null) => {
      answeredTerms.current.remote.add(term);
      setRemoteCache((m) => new Map(m).set(term, value));
      setActive(0); // the ranked results may reorder the list: start again from the best match
    };
    const t = setTimeout(() => {
      fetch(`/api/search?scope=remote&q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d: CatalogResults & { error?: string }) => save(d.error ? null : asCatalog(d)))
        .catch((e) => e.name !== "AbortError" && save(null));
    }, 200);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [wantRemote, term]);

  /*
   * The best answer so far leads (MusicBrainz's when it has come back, as it includes Liner's
   * matches too; otherwise the instant one); anything only the other sources found is added after
   * it, so the top of the list doesn't jump. The best section comes first: an artist and their
   * most played albums, or albums.
   */
  const items = ((): Item[] => {
    if (!searching) return [];
    const seen = new Set<string>();
    const album = (a: AlbumHit, group: string): Item[] => {
      if (seen.has(`album:${a.id}`)) return [];
      seen.add(`album:${a.id}`);
      return [{ kind: "album", id: a.id, title: a.title, sub: a.artist, year: a.year, group }];
    };
    const artist = (a: ArtistHit): Item[] => {
      if (mode !== "go" || seen.has(`artist:${a.id}`)) return [];
      seen.add(`artist:${a.id}`);
      return [{ kind: "artist", id: a.id, title: a.name, sub: a.sub, group: "Artists" }];
    };
    const sources = [remoteHit, instant, localHit].filter(hasAny);
    const view = sources[0] ?? EMPTY_RESULTS;
    const rest = sources.slice(1);
    const artists = [...view.artists, ...rest.flatMap((s) => s.artists)].flatMap(artist).slice(0, 4);
    const fromArtist = view.artistAlbums ? view.artistAlbums.albums.flatMap((a) => album(a, `Popular from ${view.artistAlbums!.artist.name}`)) : [];
    const albums = [...view.albums, ...rest.flatMap((s) => s.albums)].flatMap((a) => album(a, "Albums")).slice(0, 10);
    const members: Item[] =
      mode === "go" && localHit
        ? localHit.members.map((m) => ({ kind: "member", id: m.username, title: m.display_name, sub: `@${m.username}`, group: "Members" }))
        : [];
    const more: Item[] =
      remoteHit === undefined && !wantRemote
        ? [{ kind: "more", id: term, title: `Search all of MusicBrainz for “${term}”`, sub: "For rarer music that isn’t on Liner yet", group: "Not it?" }]
        : [];
    // When albums lead, artists still come early: the best three albums, the artists, then the rest
    const moreAlbums = albums.slice(3).map((a) => ({ ...a, group: "More albums" }));
    const ordered = view.lead === "artists" ? [...artists, ...fromArtist, ...albums] : [...albums.slice(0, 3), ...artists, ...moreAlbums];
    return [...ordered, ...members, ...more];
  })();

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (item: Item) => {
    if (item.kind === "more") {
      setAsked((s) => new Set(s).add(item.id));
      return;
    }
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

  const found = items.some((i) => i.kind !== "more");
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
          {!searching ? (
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
                  className={`palette-item${item.kind === "more" ? " palette-more" : ""}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  {item.kind === "album" ? (
                    <CoverArt id={item.id} title={item.title} />
                  ) : item.kind === "member" ? (
                    <Avatar username={item.id} name={item.title} size={44} link={false} />
                  ) : item.kind === "more" ? (
                    <span className="palette-more-icon" aria-hidden>
                      <svg width="18" height="18" viewBox="0 0 24 24">
                        <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                        <path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </span>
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
          {searching && wantRemote ? <div className="palette-hint">Searching all of MusicBrainz…</div> : null}
          {searching && remoteHit === null ? <div className="palette-hint">MusicBrainz isn’t responding right now. Showing Liner results only.</div> : null}
          {searching && remoteHit && !found ? <div className="palette-hint">Nothing found for “{term}”.</div> : null}
        </div>
        <div className="palette-foot">
          <span>↑↓ to move</span>
          <span>↵ to {mode === "log" ? "log" : "open"}</span>
        </div>
      </div>
    </>
  );
}
