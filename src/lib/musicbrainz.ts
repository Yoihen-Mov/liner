import "server-only";
import { all, get, run, tx, type Param } from "./db";
import { indexCatalog } from "./catalog-index";
import { USER_AGENT } from "./site";

/**
 * MusicBrainz is the canonical catalog (core data is CC0). Liner imports a release group
 * the first time someone opens it, then serves it from its own tables.
 * The public API allows about one request per second, so every call goes through one queue.
 */
const BASE = "https://musicbrainz.org/ws/2";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isMbid = (id: string) => UUID.test(id);

let lastCall = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Job = { run: () => Promise<void> };
// Someone waiting on a page or a search goes ahead of imports and genre backfill
const queues = { now: [] as Job[], later: [] as Job[] };
let pumping = false;

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (let job = queues.now.shift() ?? queues.later.shift(); job; job = queues.now.shift() ?? queues.later.shift()) await job.run();
  } finally {
    pumping = false;
  }
}

async function request<T>(pathAndQuery: string): Promise<T | null> {
  const sep = pathAndQuery.includes("?") ? "&" : "?";
  for (let attempt = 0; ; attempt++) {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch(`${BASE}${pathAndQuery}${sep}fmt=json`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404 || res.status === 400) return null;
    // 503 is MusicBrainz's rate-limit (and "busy") answer: back off briefly and retry
    if (res.status === 503 && attempt < 3) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`MusicBrainz responded ${res.status}`);
    return (await res.json()) as T;
  }
}

type MbOptions = {
  /** Imports and genre backfill: runs only when nobody is waiting on a page or a search. */
  background?: boolean;
  /** A search the person has typed past: if it's still queued when its turn comes, it's dropped. */
  signal?: AbortSignal;
};

/** One request at a time, about one a second, as MusicBrainz asks. */
function mb<T>(pathAndQuery: string, { background = false, signal }: MbOptions = {}): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    (background ? queues.later : queues.now).push({
      run: async () => {
        if (signal?.aborted) return reject(signal.reason);
        try {
          resolve(await request<T>(pathAndQuery));
        } catch (e) {
          reject(e);
        }
      },
    });
    void pump();
  });
}

type Credit = { name: string; joinphrase?: string; artist: { id: string; name: string; "sort-name"?: string; disambiguation?: string } };
type ReleaseGroup = {
  id: string;
  title: string;
  "primary-type"?: string | null;
  "secondary-types"?: string[];
  "first-release-date"?: string;
  "artist-credit"?: Credit[];
  releases?: { id: string; status?: string; date?: string }[];
  score?: number;
  genres?: { name: string; count: number }[];
};
type Release = { media?: { position: number; tracks?: { position: number; title: string; length?: number | null }[] }[] };
type Artist = { id: string; name: string; "sort-name"?: string; disambiguation?: string; type?: string | null; country?: string | null };

export type CatalogHit = {
  id: string;
  title: string;
  artist: string;
  artistId: string | null;
  year: string;
  type: string;
  /** MusicBrainz secondary types: Live, Compilation, Mixtape/Street… */
  secondary?: string[];
};

const creditText = (credits: Credit[] = []) => credits.map((c) => c.name + (c.joinphrase ?? "")).join("");

type ArtistInput = { id: string; name: string; "sort-name"?: string; disambiguation?: string; type?: string | null; country?: string | null };

/** Inserts many rows with one statement per 50, so a whole discography is a few round trips to the database. */
async function insertRows<T>(rows: T[], sql: (values: string) => string, cols: number, args: (row: T) => Param[]) {
  const placeholders = `(${Array(cols).fill("?").join(", ")})`;
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = rows.slice(i, i + 50);
    await run(sql(chunk.map(() => placeholders).join(", ")), ...chunk.flatMap(args));
  }
}

async function upsertArtists(artists: ArtistInput[]) {
  const unique = [...new Map(artists.map((a) => [a.id, a])).values()];
  await insertRows(
    unique,
    (values) => `INSERT INTO artists (id, name, sort_name, disambiguation, type, country) VALUES ${values}
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_name = excluded.sort_name,
       disambiguation = excluded.disambiguation,
       type = CASE WHEN excluded.type <> '' THEN excluded.type ELSE artists.type END,
       country = CASE WHEN excluded.country <> '' THEN excluded.country ELSE artists.country END`,
    6,
    (a) => [a.id, a.name, a["sort-name"] ?? "", a.disambiguation ?? "", a.type ?? "", a.country ?? ""],
  );
  await indexCatalog(unique.map((a) => ({ kind: "artist", id: a.id, text: a.name })));
}

async function upsertAlbums(groups: ReleaseGroup[]) {
  await upsertArtists(groups.flatMap((rg) => (rg["artist-credit"]?.[0]?.artist ? [rg["artist-credit"][0].artist] : [])));
  await insertRows(
    groups,
    (values) => `INSERT INTO albums (id, title, artist_id, artist_credit, primary_type, secondary_types, first_release_date)
     VALUES ${values}
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, artist_id = excluded.artist_id,
       artist_credit = excluded.artist_credit, primary_type = excluded.primary_type,
       secondary_types = excluded.secondary_types, first_release_date = excluded.first_release_date`,
    7,
    (rg) => {
      const credits = rg["artist-credit"] ?? [];
      return [
        rg.id, rg.title, credits[0]?.artist?.id ?? null, creditText(credits) || "Unknown artist",
        rg["primary-type"] ?? "", (rg["secondary-types"] ?? []).join(", "), rg["first-release-date"] ?? "",
      ];
    },
  );
  await indexCatalog(groups.map((rg) => ({ kind: "album", id: rg.id, text: `${rg.title} ${creditText(rg["artist-credit"])}` })));
}

const importing = new Map<string, Promise<boolean>>();

/**
 * Make sure an album and its tracklist are in the local catalog. Returns false if MusicBrainz doesn't know it.
 * Callers at the same time (an album page and its title, a double click) share one import.
 */
export function ensureAlbum(id: string): Promise<boolean> {
  let job = importing.get(id);
  if (!job) {
    job = importAlbum(id).finally(() => importing.delete(id));
    importing.set(id, job);
  }
  return job;
}

async function importAlbum(id: string): Promise<boolean> {
  if (!isMbid(id)) return false;
  const row = await get<{ tracks_fetched_at: string | null }>("SELECT tracks_fetched_at FROM albums WHERE id = ?", id);
  if (row?.tracks_fetched_at) return true;

  const rg = await mb<ReleaseGroup>(`/release-group/${id}?inc=artist-credits+releases+genres`);
  if (!rg) return false;
  await upsertAlbums([rg]);
  if (rg.genres?.length) await saveGenres(id, rg.genres);

  // Use the earliest official release for the tracklist
  const releases = (rg.releases ?? [])
    .filter((r) => !r.status || r.status === "Official")
    .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  const pick = releases[0] ?? rg.releases?.[0];
  const release = pick ? await mb<Release>(`/release/${pick.id}?inc=recordings`) : null;

  await tx(async () => {
    await run("DELETE FROM tracks WHERE album_id = ?", id);
    const tracks = (release?.media ?? []).flatMap((medium) => (medium.tracks ?? []).map((t) => ({ disc: medium.position, ...t })));
    await insertRows(
      tracks,
      (values) => `INSERT OR REPLACE INTO tracks (album_id, disc, position, title, length_ms) VALUES ${values}`,
      5,
      (t) => [id, t.disc, t.position, t.title, t.length ?? null],
    );
    await run("UPDATE albums SET tracks_fetched_at = datetime('now') WHERE id = ?", id);
  });
  return true;
}

/**
 * Make sure an artist and their albums and EPs are in the local catalog. `background` (the
 * catalog pre-load) waits behind anyone loading a page or searching.
 */
export async function ensureArtist(id: string, { background = false } = {}): Promise<boolean> {
  if (!isMbid(id)) return false;
  const row = await get<{ discog_fetched_at: string | null }>("SELECT discog_fetched_at FROM artists WHERE id = ?", id);
  if (row?.discog_fetched_at) return true;

  const artist = await mb<Artist>(`/artist/${id}`, { background });
  if (!artist) return false;
  await upsertArtists([artist]);

  const browse = await mb<{ "release-groups": ReleaseGroup[] }>(
    `/release-group?artist=${id}&type=album|ep&inc=artist-credits&limit=100`,
    { background },
  );
  await tx(async () => {
    await upsertAlbums(browse?.["release-groups"] ?? []);
    await run("UPDATE artists SET discog_fetched_at = datetime('now') WHERE id = ?", id);
  });
  return true;
}

/**
 * Fills in MusicBrainz's details (type, release date, full artist credit) for up to 50 albums
 * already in the catalog, in one background search. False when MusicBrainz couldn't answer.
 */
export async function fillReleaseGroups(ids: string[]): Promise<boolean> {
  const wanted = ids.filter(isMbid).slice(0, 50);
  if (!wanted.length) return true;
  const data = await mb<{ "release-groups": ReleaseGroup[] }>(
    `/release-group?query=${encodeURIComponent(`rgid:(${wanted.join(" OR ")})`)}&limit=100`,
    { background: true },
  ).catch(() => null);
  if (!data) return false;
  await upsertAlbums((data["release-groups"] ?? []).filter((rg) => wanted.includes(rg.id)));
  return true;
}

/** Release groups the server fetched for recent searches, so logging from search needs no extra request. */
const recentGroups = new Map<string, ReleaseGroup>();

/**
 * Make sure an album row exists, as cheaply as possible. If it came from a recent search, the
 * server already holds its MusicBrainz data, so no request is needed; the tracklist loads
 * when someone opens the album page.
 */
export async function ensureAlbumQuick(id: string): Promise<boolean> {
  if (!isMbid(id)) return false;
  if (await get("SELECT 1 AS x FROM albums WHERE id = ?", id)) return true;
  const rg = recentGroups.get(id);
  if (rg) {
    await upsertAlbums([rg]);
    return true;
  }
  return ensureAlbum(id);
}

export type MbArtistHit = {
  id: string;
  name: string;
  disambiguation?: string;
  type?: string | null;
  country?: string | null;
  score?: number;
  aliases?: { name: string }[];
};

/** Raw MusicBrainz artist search (Lucene syntax), ahead of background work. search.ts does the ranking. */
export async function searchArtists(lucene: string, signal?: AbortSignal): Promise<MbArtistHit[]> {
  const data = await mb<{ artists?: MbArtistHit[] }>(`/artist?query=${encodeURIComponent(lucene)}&limit=100`, { signal });
  return data?.artists ?? [];
}

/** Raw MusicBrainz album, EP and single search (Lucene syntax). Not stored until someone opens or logs one. */
export async function searchReleaseGroups(lucene: string, signal?: AbortSignal): Promise<CatalogHit[]> {
  const data = await mb<{ "release-groups": ReleaseGroup[] }>(`/release-group?query=${encodeURIComponent(lucene)}&limit=100`, { signal });
  const groups = (data?.["release-groups"] ?? []).filter((rg) => rg["primary-type"] && ["Album", "EP", "Single"].includes(rg["primary-type"]));
  for (const rg of groups) recentGroups.set(rg.id, rg);
  if (recentGroups.size > 2000) recentGroups.clear();
  return groups.map((rg) => ({
    id: rg.id,
    title: rg.title,
    artist: creditText(rg["artist-credit"]),
    artistId: rg["artist-credit"]?.[0]?.artist.id ?? null,
    year: (rg["first-release-date"] ?? "").slice(0, 4),
    type: rg["primary-type"] ?? "",
    secondary: rg["secondary-types"] ?? [],
  }));
}

/** Cover Art Archive serves the front cover of a release group at a stable URL. */
export const coverUrl = (albumId: string, size: 250 | 500 = 500) =>
  `https://coverartarchive.org/release-group/${albumId}/front-${size}`;

/* ---------- Matching imported history ---------- */

const EDITION = /\s*[([][^)\]]*\b(deluxe|remaster(ed)?|edition|expanded|anniversary|bonus|version|mono|stereo|explicit)\b[^)\]]*[)\]]\s*$/i;
const DASH_EDITION = /\s+[-–]\s+[^-–]*\b(remaster(ed)?|deluxe|edition|version)\b.*$/i;

/** "Abbey Road (Remastered 2019)" and "Rumours - 2004 Remaster" both become the plain album title. */
export function cleanAlbumTitle(title: string): string {
  let s = title;
  for (let i = 0; i < 3; i++) s = s.replace(EDITION, "").replace(DASH_EDITION, "");
  return s.trim() || title;
}

/**
 * Find the MusicBrainz release group for an album name from a streaming history or CSV, and store it
 * in the catalog. Returns null when there's no confident match.
 */
export async function matchReleaseGroup(artist: string, album: string): Promise<string | null> {
  const esc = (s: string) => s.replace(/["\\]/g, " ").trim();
  const title = cleanAlbumTitle(album);
  const data = await mb<{ "release-groups": ReleaseGroup[] }>(
    `/release-group?query=${encodeURIComponent(`releasegroup:"${esc(title)}" AND artist:"${esc(artist)}"`)}&limit=5`,
    { background: true },
  );
  const best = (data?.["release-groups"] ?? []).find((rg) => (rg.score ?? 0) >= 80);
  if (!best) return null;
  await upsertAlbums([best]);
  return best.id;
}

/* ---------- Genres ---------- */

/** Keeps an album's three most-voted MusicBrainz genres. */
async function saveGenres(albumId: string, genres: { name: string; count: number }[]) {
  const top = [...genres].filter((g) => g.count > 0).sort((a, b) => b.count - a.count).slice(0, 3);
  await tx(async () => {
    await run("DELETE FROM album_genres WHERE album_id = ?", albumId);
    for (const g of top) await run("INSERT OR IGNORE INTO album_genres (album_id, genre, votes) VALUES (?, ?, ?)", albumId, g.name, g.count);
    await run("UPDATE albums SET genres_fetched_at = datetime('now') WHERE id = ?", albumId);
  });
}

declare global {
  // One genre backfill at a time per server process, kept across dev hot reloads
  var __linerGenreQueue: Set<string> | undefined;
}
const genreQueue = (globalThis.__linerGenreQueue ??= new Set<string>());
let genreWorker: Promise<void> | null = null;

/**
 * Fetches genres in the background for albums that don't have them yet. An album with no
 * genres of its own on MusicBrainz borrows its lead artist's. Safe to call on every page view.
 */
export async function backfillGenres(albumIds: string[]) {
  const ids = albumIds.filter(isMbid);
  if (!ids.length) return;
  try {
    const missing = await all<{ id: string }>(
      `SELECT id FROM albums WHERE genres_fetched_at IS NULL AND id IN (${ids.map(() => "?").join(", ")})`,
      ...ids,
    );
    for (const r of missing) genreQueue.add(r.id);
  } catch {
    return; // the database is unreachable; the next page view will try again
  }
  if (genreWorker || !genreQueue.size) return;
  genreWorker = (async () => {
    try {
      for (const id of genreQueue) {
        genreQueue.delete(id);
        try {
          const rg = await mb<ReleaseGroup>(`/release-group/${id}?inc=genres+artist-credits`, { background: true });
          let genres = rg?.genres ?? [];
          const artistId = rg?.["artist-credit"]?.[0]?.artist.id;
          if (!genres.length && artistId) {
            genres = (await mb<{ genres?: { name: string; count: number }[] }>(`/artist/${artistId}?inc=genres`, { background: true }))?.genres ?? [];
          }
          await saveGenres(id, genres);
        } catch {
          // Leave it for the next page view
        }
      }
    } finally {
      genreWorker = null;
    }
  })();
}

/** How many of these albums are still waiting for genres. */
export async function genresPending(albumIds: string[]) {
  if (!albumIds.length) return 0;
  const done = await all<{ id: string }>(
    `SELECT id FROM albums WHERE genres_fetched_at IS NOT NULL AND id IN (${albumIds.map(() => "?").join(", ")})`,
    ...albumIds,
  );
  return albumIds.length - done.length;
}
