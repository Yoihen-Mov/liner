import "server-only";
import { all, run, tx } from "./db";
import { ensureSearchIndex, indexCatalog } from "./catalog-index";
import {
  albumPopularity,
  artistPopularity,
  topAlbumsForArtist,
  topArtists,
  topReleaseGroups,
  type StatsRange,
  type TopAlbum,
  type TopArtist,
  type TopListAlbum,
} from "./listenbrainz";
import { ensureArtist, fillReleaseGroups } from "./musicbrainz";
import { fillArtistPhotos } from "./artist-photos";

/**
 * Fills the catalog with the music people play most, so a search for anything well known is
 * answered from Liner's own database at once instead of waiting on MusicBrainz. Album pages
 * still fetch their tracklist from MusicBrainz on first open.
 *
 * 1. ListenBrainz's site-wide top 1000 artists and albums over several spans (all time, the past
 *    year, half year and month, which also catches new releases): about ten requests.
 * 2. Each of those artists' main albums: from ListenBrainz with play counts, or, when ListenBrainz
 *    refuses (it has started asking some callers for a login), the discography from MusicBrainz.
 * 3. Type and release date for albums that came from the lists, from MusicBrainz, 50 per request.
 *
 * MusicBrainz requests here wait behind anyone loading a page or searching. The job runs on the
 * server, started by the first request after it wakes, and saves progress as it goes: when Render
 * puts the free server to sleep halfway, the next wake carries on. It refreshes monthly.
 * PRELOAD_ARTISTS caps step 2 (default 3000); 0 turns the pre-load off.
 */
const MAX_ARTISTS = Math.min(Number(process.env.PRELOAD_ARTISTS ?? 3000) || 0, 5000);
const RANGES: StatsRange[] = ["all_time", "year", "half_yearly", "month"];
const ALBUMS_PER_ARTIST = 12;
const REFRESH_DAYS = 30;
// ListenBrainz allows 30 requests per 10 seconds; three at a time leaves room for searches
const WORKERS = 3;

declare global {
  var __linerPreload: { running: boolean; checkedAt: number } | undefined;
}
const state = (globalThis.__linerPreload ??= { running: false, checkedAt: 0 });

/** Starts the pre-load unless it's running or was checked in the last hour. Never throws. */
export function ensurePreload() {
  if (!MAX_ARTISTS || state.running || Date.now() - state.checkedAt < 3_600_000) return;
  state.running = true;
  state.checkedAt = Date.now();
  void runPreload()
    .catch((e) => console.error("Catalog pre-load stopped; it will try again within the hour", e))
    .finally(() => (state.running = false));
}

async function runPreload() {
  await ensureSearchIndex();
  const stale = new Date(Date.now() - REFRESH_DAYS * 864e5).toISOString();

  // 1. The top lists, refreshed monthly
  const listed = await all<{ value: string }>("SELECT value FROM meta WHERE key = 'preload_lists'");
  if (!listed[0] || listed[0].value < stale) {
    const artists = new Map<string, TopArtist>();
    const albums = new Map<string, TopListAlbum>();
    for (const range of RANGES) {
      for (const a of (await topArtists(range)) ?? []) if (!artists.has(a.id)) artists.set(a.id, a);
      for (const g of (await topReleaseGroups(range)) ?? []) if (!albums.has(g.id)) albums.set(g.id, g);
    }
    if (!artists.size && !albums.size) return; // ListenBrainz unavailable: the next check tries again
    // The site-wide lists count plays on a different scale from album counts; ListenBrainz's
    // popularity figures match the albums', so search can weigh an artist against their albums
    const ids = [...artists.keys()];
    for (let i = 0; i < ids.length; i += 100) {
      const pop = await artistPopularity(ids.slice(i, i + 100));
      for (const [id, p] of pop) {
        const a = artists.get(id);
        if (a && p.listens > a.listens) a.listens = p.listens;
      }
    }
    await saveLists([...artists.values()], [...albums.values()]);
    await run(
      "INSERT INTO meta (key, value) VALUES ('preload_lists', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      new Date().toISOString(),
    );
  }

  // Artist photos from Wikimedia Commons: quick (100 artists a request), so before the long step 2
  await fillArtistPhotos().catch((e) => console.error("Artist photos stopped; they'll be tried again", e));

  // 2. Each listed artist's albums, most played artists first
  const todo = await all<{ id: string; name: string }>(
    `SELECT id, name FROM artists WHERE listens > 0 AND (preloaded_at IS NULL OR preloaded_at < ?) ORDER BY listens DESC LIMIT ?`,
    stale, MAX_ARTISTS,
  );
  let saved = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let artist = todo.shift(); artist; artist = todo.shift()) if (await loadArtistAlbums(artist)) saved++;
    }),
  );

  // 3. Type and date for albums that came from the lists
  let filled = 0;
  for (;;) {
    const batch = (await all<{ id: string }>("SELECT id FROM albums WHERE primary_type = '' AND listens > 0 ORDER BY listens DESC LIMIT 50")).map((r) => r.id);
    if (!batch.length || !(await fillReleaseGroups(batch))) break;
    // Not on MusicBrainz any more, or no type there: don't ask again
    await run(`UPDATE albums SET primary_type = 'Other' WHERE primary_type = '' AND id IN (${batch.map(() => "?").join(", ")})`, ...batch);
    filled += batch.length;
  }
  if (saved || filled) console.log(`Catalog pre-load: albums saved for ${saved} artists, details filled in for ${filled} albums`);
}

/** Saves the top lists: artists with their play counts, and albums with theirs (type and date come in step 3). */
async function saveLists(artists: TopArtist[], albums: TopListAlbum[]) {
  for (let i = 0; i < artists.length; i += 100) {
    const chunk = artists.slice(i, i + 100);
    await tx(async () => {
      await run(
        `INSERT INTO artists (id, name, listens) VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}
         ON CONFLICT(id) DO UPDATE SET listens = max(artists.listens, excluded.listens)`,
        ...chunk.flatMap((a) => [a.id, a.name, a.listens]),
      );
      await indexCatalog(chunk.map((a) => ({ kind: "artist", id: a.id, text: a.name })));
    });
  }
  for (let i = 0; i < albums.length; i += 100) {
    const chunk = albums.slice(i, i + 100);
    await tx(async () => {
      // A solo artist's album can point at its artist now; a shared credit is linked when MusicBrainz fills it in
      const solo = chunk.filter((g) => g.artistIds.length === 1);
      if (solo.length) {
        await run(
          `INSERT OR IGNORE INTO artists (id, name) VALUES ${solo.map(() => "(?, ?)").join(", ")}`,
          ...solo.flatMap((g) => [g.artistIds[0], g.artist || "Unknown artist"]),
        );
      }
      await run(
        `INSERT INTO albums (id, title, artist_id, artist_credit, listens) VALUES ${chunk.map(() => "(?, ?, ?, ?, ?)").join(", ")}
         ON CONFLICT(id) DO UPDATE SET listens = max(albums.listens, excluded.listens)`,
        ...chunk.flatMap((g) => [g.id, g.title, g.artistIds.length === 1 ? g.artistIds[0] : null, g.artist || "Unknown artist", g.listens]),
      );
      await indexCatalog(chunk.map((g) => ({ kind: "album", id: g.id, text: `${g.title} ${g.artist}` })));
    });
  }
}

/** One artist's main albums. False when neither ListenBrainz nor MusicBrainz could answer: left for next time. */
async function loadArtistAlbums(artist: { id: string; name: string }): Promise<boolean> {
  const top = await topAlbumsForArtist(artist.id, undefined, true);
  if (top) {
    await saveTopAlbums(artist, top.slice(0, ALBUMS_PER_ARTIST));
  } else {
    // ListenBrainz refused: the discography from MusicBrainz, then play counts if ListenBrainz gives them
    if (!(await ensureArtist(artist.id, { background: true }).catch(() => false))) return false;
    const ids = (await all<{ id: string }>("SELECT id FROM albums WHERE artist_id = ?", artist.id)).map((r) => r.id);
    const pop = ids.length ? await albumPopularity(ids) : new Map();
    const counted = [...pop].filter(([, p]) => p.listens > 0);
    if (counted.length) {
      await run(
        `UPDATE albums SET listens = v.column2 FROM (VALUES ${counted.map(() => "(?, ?)").join(", ")}) AS v WHERE albums.id = v.column1`,
        ...counted.flatMap(([id, p]) => [id, p.listens]),
      );
    }
  }
  await run("UPDATE artists SET preloaded_at = ? WHERE id = ?", new Date().toISOString(), artist.id);
  return true;
}

/** Albums from ListenBrainz's per-artist list, without overwriting richer data from MusicBrainz. */
async function saveTopAlbums(artist: { id: string; name: string }, albums: TopAlbum[]) {
  if (!albums.length) return;
  await tx(async () => {
    // A collaboration is filed under its first credited artist, who may not be saved yet
    const others = albums.filter((a) => a.artistId !== artist.id);
    if (others.length) {
      await run(`INSERT OR IGNORE INTO artists (id, name) VALUES ${others.map(() => "(?, ?)").join(", ")}`, ...others.flatMap((a) => [a.artistId, a.artistName]));
    }
    await run(
      `INSERT INTO albums (id, title, artist_id, artist_credit, primary_type, first_release_date, listens)
       VALUES ${albums.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ")}
       ON CONFLICT(id) DO UPDATE SET listens = max(albums.listens, excluded.listens),
         artist_id = excluded.artist_id,
         primary_type = CASE WHEN albums.primary_type = '' THEN excluded.primary_type ELSE albums.primary_type END,
         first_release_date = CASE WHEN albums.first_release_date = '' THEN excluded.first_release_date ELSE albums.first_release_date END`,
      ...albums.flatMap((a) => [a.id, a.title, a.artistId, a.artist || a.artistName, a.type, a.date, a.listens]),
    );
    await indexCatalog([
      ...others.map((a) => ({ kind: "artist" as const, id: a.artistId, text: a.artistName })),
      ...albums.map((a) => ({ kind: "album" as const, id: a.id, text: `${a.title} ${a.artist || a.artistName}` })),
    ]);
  });
}
