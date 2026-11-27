import "server-only";
import { all, exists, get, run, tx, type Param } from "./db";
import { matchReleaseGroup } from "./musicbrainz";
import { USER_AGENT } from "./site";

/**
 * History imports (requirement L5). Members bring their past listening in from a Spotify
 * extended-history export, a CSV file or Last.fm. Each album is matched to MusicBrainz in the
 * background (about one a second, the catalog's rate limit) and lands in the diary as an
 * imported log, which is kept out of everyone's feeds.
 */

export type ImportItemInput = { artist: string; album: string; listenedOn: string; rating?: number | null };
export type ImportSource = "spotify" | "csv" | "lastfm";

export const MAX_IMPORT_ITEMS = 300;

declare global {
  // Imports in progress, kept across dev hot reloads so a job is never run twice
  var __linerImportsRunning: Set<number> | undefined;
}
const running = (globalThis.__linerImportsRunning ??= new Set<number>());

export const hasActiveImport = (userId: number) =>
  exists("SELECT 1 AS x FROM imports WHERE user_id = ? AND status IN ('queued', 'running')", userId);

export function createImport(userId: number, source: ImportSource, items: ImportItemInput[]): Promise<number> {
  return tx(async () => {
    const id = (await run("INSERT INTO imports (user_id, source) VALUES (?, ?)", userId, source)).lastInsertRowid;
    // 100 rows per statement keeps a 300-album import to a handful of round trips to the database
    const rows = items.slice(0, MAX_IMPORT_ITEMS);
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      await run(
        `INSERT OR IGNORE INTO import_items (import_id, artist, album, listened_on, rating) VALUES ${chunk.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
        ...chunk.flatMap((it): Param[] => [id, it.artist, it.album, it.listenedOn, it.rating ?? null]),
      );
    }
    await run("UPDATE imports SET total = (SELECT COUNT(*) FROM import_items WHERE import_id = ?) WHERE id = ?", id, id);
    return id;
  });
}

export async function runImport(id: number): Promise<void> {
  if (running.has(id)) return;
  running.add(id);
  try {
    const job = await get<{ user_id: number }>("SELECT user_id FROM imports WHERE id = ?", id);
    if (!job) return;
    await run("UPDATE imports SET status = 'running' WHERE id = ?", id);
    for (;;) {
      const item = await get<{ artist: string; album: string; listened_on: string; rating: number | null }>(
        "SELECT artist, album, listened_on, rating FROM import_items WHERE import_id = ? AND status = 'pending' LIMIT 1",
        id,
      );
      if (!item) break;
      let albumId: string | null = null;
      try {
        albumId = await matchReleaseGroup(item.artist, item.album);
      } catch {
        albumId = null; // catalog trouble for this one album: count it as unmatched and carry on
      }
      await tx(async () => {
        if (albumId) {
          const exists = await get(
            "SELECT 1 AS x FROM logs WHERE user_id = ? AND album_id = ? AND listened_on = ?",
            job.user_id, albumId, item.listened_on,
          );
          if (!exists) {
            await run(
              "INSERT INTO logs (user_id, album_id, listened_on, rating, imported) VALUES (?, ?, ?, ?, 1)",
              job.user_id, albumId, item.listened_on, item.rating,
            );
          }
          // An imported rating never overrides an opinion the member already gave on Liner
          if (item.rating) {
            await run(
              `INSERT INTO ratings (user_id, album_id, rating, liked, counted)
               VALUES (?, ?, ?, 0, (SELECT trusted FROM users WHERE id = ?)) ON CONFLICT(user_id, album_id) DO NOTHING`,
              job.user_id, albumId, item.rating, job.user_id,
            );
          }
        }
        await run(
          "UPDATE import_items SET status = ?, album_id = ? WHERE import_id = ? AND artist = ? AND album = ?",
          albumId ? "matched" : "unmatched", albumId, id, item.artist, item.album,
        );
        await run("UPDATE imports SET processed = processed + 1, matched = matched + ? WHERE id = ?", albumId ? 1 : 0, id);
      });
    }
    await run("UPDATE imports SET status = 'done', finished_at = datetime('now') WHERE id = ?", id);
  } catch (e) {
    await run("UPDATE imports SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?", String(e).slice(0, 300), id);
  } finally {
    running.delete(id);
  }
}

/** Picks up imports that stopped when the server restarted. */
export async function resumeImports(userId: number) {
  for (const r of await all<{ id: number }>("SELECT id FROM imports WHERE user_id = ? AND status IN ('queued', 'running')", userId)) {
    if (!running.has(r.id)) void runImport(r.id);
  }
}

export type ImportRow = {
  id: number;
  source: ImportSource;
  status: "queued" | "running" | "done" | "failed";
  total: number;
  processed: number;
  matched: number;
  error: string | null;
  created_at: string;
};

export const importsFor = (userId: number) =>
  all<ImportRow>(
    "SELECT id, source, status, total, processed, matched, error, created_at FROM imports WHERE user_id = ? ORDER BY id DESC LIMIT 8",
    userId,
  );

export const unmatchedItems = (importId: number) =>
  all<{ artist: string; album: string }>(
    "SELECT artist, album FROM import_items WHERE import_id = ? AND status = 'unmatched' ORDER BY artist LIMIT 50",
    importId,
  );

/* ---------- Last.fm ---------- */

export const lastfmEnabled = () => !!process.env.LASTFM_API_KEY;

type LastfmTrack = { artist?: { "#text"?: string }; album?: { "#text"?: string }; date?: { uts?: string } };

/**
 * Reads a member's most recent 1,000 scrobbles and turns them into albums: any album with at
 * least three scrobbles, dated by the last time it was played. Needs LASTFM_API_KEY.
 */
export async function lastfmItems(username: string): Promise<ImportItemInput[] | { error: string }> {
  const key = process.env.LASTFM_API_KEY;
  if (!key) return { error: "Last.fm import isn’t set up on this server yet." };
  const albums = new Map<string, { artist: string; album: string; plays: number; last: string }>();
  for (let page = 1; page <= 5; page++) {
    const url = `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&format=json&limit=200&page=${page}&user=${encodeURIComponent(username)}&api_key=${encodeURIComponent(key)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": USER_AGENT } });
    if (res.status === 404) return { error: "We couldn’t find that Last.fm user." };
    if (!res.ok) return { error: "Last.fm isn’t responding right now. Try again in a minute." };
    const data = (await res.json()) as { recenttracks?: { track?: LastfmTrack[]; "@attr"?: { totalPages?: string } }; error?: number };
    if (data.error === 6) return { error: "We couldn’t find that Last.fm user." };
    for (const t of data.recenttracks?.track ?? []) {
      const artist = t.artist?.["#text"]?.trim();
      const album = t.album?.["#text"]?.trim();
      const uts = Number(t.date?.uts);
      if (!artist || !album || !uts) continue; // skips "now playing" and tracks without an album
      const day = new Date(uts * 1000).toISOString().slice(0, 10);
      const k = `${artist.toLowerCase()}\u0000${album.toLowerCase()}`;
      const a = albums.get(k) ?? { artist, album, plays: 0, last: day };
      a.plays += 1;
      if (day > a.last) a.last = day;
      albums.set(k, a);
    }
    if (page >= Number(data.recenttracks?.["@attr"]?.totalPages ?? 1)) break;
  }
  return [...albums.values()]
    .filter((a) => a.plays >= 3)
    .sort((a, b) => b.plays - a.plays)
    .slice(0, MAX_IMPORT_ITEMS)
    .map((a) => ({ artist: a.artist, album: a.album, listenedOn: a.last }));
}
