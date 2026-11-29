import "server-only";
import { all, get, run, tx, type Param } from "./db";
import { listenbrainzListens, listenbrainzUserExists } from "./listenbrainz";
import { cleanAlbumTitle, fillReleaseGroups, isMbid, matchReleaseGroup } from "./musicbrainz";
import { normalize } from "./match";
import { lastfmEnabled } from "./imports";
import { USER_AGENT } from "./site";

/**
 * Listening sync. A member links their ListenBrainz or Last.fm account; Liner reads the plays
 * since it last looked, works out which albums they belong to, and suggests the albums they've
 * been playing on their home page, so logging takes one tap. Only public plays are read, and
 * the link and plays are private to the member. Unlinking deletes them.
 */

export type ListenService = "listenbrainz" | "lastfm";
export const SERVICE_NAMES: Record<ListenService, string> = { listenbrainz: "ListenBrainz", lastfm: "Last.fm" };

/** How far back the first sync reads, and the most a later one ever goes back. */
const FIRST_SYNC_DAYS = 14;
const MAX_LOOKBACK_DAYS = 30;
/** A gap this long between plays of an album starts a new run of listening, with fresh counts. */
const NEW_RUN_DAYS = 30;
/** Suggestions are albums played this recently. */
const SUGGEST_DAYS = 21;
/** Syncs on a home page visit at most this often. */
const SYNC_EVERY_MINUTES = 15;
/** Catalog searches per sync for album names not yet matched; the rest wait for the next sync. */
const NAME_LOOKUPS = 15;
const MAX_SONGS = 40;
const DAY = 86_400;

export type ListeningLink = {
  service: ListenService;
  username: string;
  synced_at: string | null;
  error: string | null;
  albums: number;
};

export async function listeningLink(userId: number): Promise<ListeningLink | null> {
  const row = await get<Omit<ListeningLink, "albums">>(
    "SELECT service, username, synced_at, error FROM listening_links WHERE user_id = ?",
    userId,
  );
  if (!row) return null;
  const albums = await get<{ n: number }>("SELECT COUNT(*) AS n FROM album_plays WHERE user_id = ?", userId);
  return { ...row, albums: albums?.n ?? 0 };
}

/** Which service a member has linked, if any: one cheap read for the home page. */
export const linkedService = async (userId: number) =>
  (await get<{ service: ListenService }>("SELECT service FROM listening_links WHERE user_id = ?", userId))?.service ?? null;

/* ---------- Reading plays ---------- */

type Play = { at: number; artist: string; album: string; song: string; albumId?: string };
type Read = { plays: Play[]; newest: number } | { error: string; missing?: boolean };

async function readListenbrainz(username: string, since: number): Promise<Read> {
  const listens = await listenbrainzListens(username, since);
  if (listens === "missing") return { error: "We couldn’t find that ListenBrainz user.", missing: true };
  if (!listens) return { error: "ListenBrainz isn’t responding right now. We’ll try again soon." };
  const plays: Play[] = [];
  for (const l of listens) {
    const m = l.track_metadata;
    const albumId = m.mbid_mapping?.release_group_mbid || m.additional_info?.release_group_mbid;
    plays.push({
      at: l.listened_at,
      artist: m.artist_name?.trim() ?? "",
      album: m.release_name?.trim() ?? "",
      song: m.track_name?.trim() || m.mbid_mapping?.recording_name || "",
      albumId: albumId && isMbid(albumId) ? albumId : undefined,
    });
  }
  return { plays, newest: Math.max(since, ...listens.map((l) => l.listened_at)) };
}

type LastfmTrack = { name?: string; artist?: { "#text"?: string }; album?: { "#text"?: string }; date?: { uts?: string } };

async function readLastfm(username: string, since: number): Promise<Read> {
  const key = process.env.LASTFM_API_KEY;
  if (!key) return { error: "Last.fm isn’t set up on this server." };
  const plays: Play[] = [];
  // Last.fm lists newest first; five pages of 200 covers far more than a fortnight for nearly everyone
  for (let page = 1; page <= 5; page++) {
    const url = `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&format=json&limit=200&page=${page}&from=${since + 1}&user=${encodeURIComponent(username)}&api_key=${encodeURIComponent(key)}`;
    let data: { recenttracks?: { track?: LastfmTrack[] | LastfmTrack; "@attr"?: { totalPages?: string } }; error?: number } | null = null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": USER_AGENT }, cache: "no-store" });
      data = await res.json().catch(() => null);
      if (!data && !res.ok) return { error: "Last.fm isn’t responding right now. We’ll try again soon." };
    } catch {
      return { error: "Last.fm isn’t responding right now. We’ll try again soon." };
    }
    if (data?.error === 6) return { error: "We couldn’t find that Last.fm user.", missing: true };
    if (data?.error === 17) return { error: "That Last.fm account keeps its listening private. Turn off “Hide recent listening” on Last.fm.", missing: true };
    if (!data?.recenttracks) return { error: "Last.fm isn’t responding right now. We’ll try again soon." };
    const tracks = data.recenttracks.track;
    for (const t of Array.isArray(tracks) ? tracks : tracks ? [tracks] : []) {
      const at = Number(t.date?.uts);
      if (!at) continue; // the track playing right now has no date yet; it's read once it has finished
      plays.push({ at, artist: t.artist?.["#text"]?.trim() ?? "", album: t.album?.["#text"]?.trim() ?? "", song: t.name?.trim() ?? "" });
    }
    if (page >= Number(data.recenttracks["@attr"]?.totalPages ?? 1)) break;
  }
  return { plays, newest: Math.max(since, ...plays.map((p) => p.at)) };
}

/** Whether the account exists and its plays can be read: null if so, else what's wrong. */
export async function checkAccount(service: ListenService, username: string): Promise<string | null> {
  if (service === "listenbrainz") {
    const exists = await listenbrainzUserExists(username);
    if (exists === null) return "ListenBrainz isn’t responding right now. Try again in a minute.";
    return exists ? null : "We couldn’t find that ListenBrainz user.";
  }
  if (!lastfmEnabled()) return "Last.fm isn’t set up on this server yet.";
  const read = await readLastfm(username, Math.floor(Date.now() / 1000) - DAY);
  return "error" in read ? read.error : null;
}

/* ---------- Matching plays to albums ---------- */

const nameKey = (artist: string, album: string) => `${normalize(artist)}\n${normalize(cleanAlbumTitle(album))}`;

/** An album already in the catalog with this title and artist, preferring albums, then EPs, then the most played. */
async function catalogMatch(artist: string, album: string): Promise<string | null> {
  const title = cleanAlbumTitle(album);
  const rows = await all<{ id: string; title: string; artist_credit: string; primary_type: string; listens: number }>(
    "SELECT id, title, artist_credit, primary_type, listens FROM albums WHERE title = ? COLLATE NOCASE LIMIT 20",
    title,
  );
  const a = normalize(artist);
  const t = normalize(title);
  const rank = (type: string) => (type === "Album" ? 0 : type === "EP" ? 1 : 2);
  // Services add to names: "JAY-Z & Kanye West" for "JAY-Z", "Kikagaku Moyo 幾何学模様" for "Kikagaku Moyo"
  const sameArtist = (credit: string) => credit === a || credit.startsWith(`${a} `) || a.startsWith(`${credit} `);
  const hits = rows
    .filter((r) => normalize(r.title) === t && sameArtist(normalize(r.artist_credit)))
    .sort((x, y) => rank(x.primary_type) - rank(y.primary_type) || y.listens - x.listens);
  return hits[0]?.id ?? null;
}

/**
 * Album ids for plays that came without one (all of Last.fm, and ListenBrainz plays it couldn't
 * map): from what was matched before, the catalog, or a MusicBrainz search for the most played.
 */
async function matchNames(plays: Play[]): Promise<void> {
  const byKey = new Map<string, { artist: string; album: string; plays: Play[] }>();
  for (const p of plays) {
    if (p.albumId || !p.artist || !p.album) continue;
    const k = nameKey(p.artist, p.album);
    const entry = byKey.get(k) ?? { artist: p.artist, album: p.album, plays: [] };
    entry.plays.push(p);
    byKey.set(k, entry);
  }
  if (!byKey.size) return;

  const keys = [...byKey.keys()];
  const known = new Map<string, { album_id: string | null; checked_at: string }>();
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    for (const r of await all<{ name_key: string; album_id: string | null; checked_at: string }>(
      `SELECT name_key, album_id, checked_at FROM album_names WHERE name_key IN (${chunk.map(() => "?").join(", ")})`,
      ...chunk,
    )) known.set(r.name_key, r);
  }

  const retryBefore = new Date(Date.now() - MAX_LOOKBACK_DAYS * DAY * 1000).toISOString();
  const found: { key: string; albumId: string | null }[] = [];
  // Most played first, so the catalog searches go to albums likely to become suggestions
  const pending = [...byKey.entries()].sort((x, y) => y[1].plays.length - x[1].plays.length);
  let lookups = 0;
  for (const [key, entry] of pending) {
    const seen = known.get(key);
    let albumId: string | null | undefined = seen?.album_id ?? undefined;
    if (!albumId) {
      // The catalog grows all the time, so it's checked again even for a name MusicBrainz didn't know
      albumId = (await catalogMatch(entry.artist, entry.album)) ?? undefined;
      const searchedRecently = !!seen && seen.checked_at > retryBefore;
      // A single play is more often a playlist track than an album; it waits until there's more.
      // Only a MusicBrainz answer is remembered as "no match": the catalog alone may just not have it yet
      if (!albumId && !searchedRecently && entry.plays.length >= 2 && lookups < NAME_LOOKUPS) {
        lookups++;
        albumId = await matchReleaseGroup(entry.artist, entry.album).catch(() => undefined);
      }
      if (albumId !== undefined) found.push({ key, albumId });
    }
    if (albumId) for (const p of entry.plays) p.albumId = albumId;
  }
  if (found.length) {
    const now = new Date().toISOString();
    await tx(async () => {
      for (const f of found) {
        await run(
          "INSERT INTO album_names (name_key, album_id, checked_at) VALUES (?, ?, ?) ON CONFLICT(name_key) DO UPDATE SET album_id = excluded.album_id, checked_at = excluded.checked_at",
          f.key, f.albumId, now,
        );
      }
    });
  }
}

/** Adds albums ListenBrainz named that aren't in the catalog yet. False when MusicBrainz couldn't answer. */
async function ensureAlbums(ids: string[]): Promise<boolean> {
  const missing: string[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const have = new Set(
      (await all<{ id: string }>(`SELECT id FROM albums WHERE id IN (${chunk.map(() => "?").join(", ")})`, ...chunk)).map((r) => r.id),
    );
    missing.push(...chunk.filter((id) => !have.has(id)));
  }
  for (let i = 0; i < missing.length; i += 50) {
    if (!(await fillReleaseGroups(missing.slice(i, i + 50)))) return false;
  }
  return true;
}

/* ---------- Saving plays ---------- */

const iso = (unix: number) => new Date(unix * 1000).toISOString();

async function savePlays(userId: number, plays: Play[]) {
  const byAlbum = new Map<string, { plays: number; songs: Set<string>; first: number; last: number }>();
  for (const p of plays) {
    if (!p.albumId) continue;
    const a = byAlbum.get(p.albumId) ?? { plays: 0, songs: new Set<string>(), first: p.at, last: p.at };
    a.plays++;
    const song = normalize(p.song);
    if (song) a.songs.add(song);
    a.first = Math.min(a.first, p.at);
    a.last = Math.max(a.last, p.at);
    byAlbum.set(p.albumId, a);
  }
  const ids = [...byAlbum.keys()];
  if (!ids.length) return;

  // Only albums the catalog has; an album MusicBrainz couldn't describe is left out
  const existing = new Map<string, { songs: string; last_played: string }>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    for (const r of await all<{ id: string; songs: string | null; last_played: string | null }>(
      `SELECT a.id, p.songs, p.last_played FROM albums a
         LEFT JOIN album_plays p ON p.user_id = ? AND p.album_id = a.id
        WHERE a.id IN (${chunk.map(() => "?").join(", ")})`,
      userId, ...chunk,
    )) existing.set(r.id, { songs: r.songs ?? "", last_played: r.last_played ?? "" });
  }

  await tx(async () => {
    for (const [albumId, a] of byAlbum) {
      const prev = existing.get(albumId);
      if (!prev) continue;
      const newRun = !prev.last_played || a.first - Date.parse(prev.last_played) / 1000 > NEW_RUN_DAYS * DAY;
      const songs = [...new Set([...(newRun ? [] : prev.songs.split("\n").filter(Boolean)), ...a.songs])].slice(0, MAX_SONGS);
      const args: Param[] = [userId, albumId, a.plays, songs.length, songs.join("\n"), iso(a.first), iso(a.last)];
      if (newRun) {
        await run(
          `INSERT INTO album_plays (user_id, album_id, plays, song_count, songs, first_played, last_played) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, album_id) DO UPDATE SET plays = excluded.plays, song_count = excluded.song_count, songs = excluded.songs,
             first_played = excluded.first_played, last_played = excluded.last_played, dismissed_at = NULL`,
          ...args,
        );
      } else {
        await run(
          `UPDATE album_plays SET plays = plays + ?, song_count = ?, songs = ?, last_played = MAX(last_played, ?)
            WHERE user_id = ? AND album_id = ?`,
          a.plays, songs.length, songs.join("\n"), iso(a.last), userId, albumId,
        );
      }
    }
  });
}

/* ---------- Syncing ---------- */

declare global {
  // Members whose plays are being read right now, kept across dev hot reloads
  var __linerSyncing: Set<number> | undefined;
}
const syncing = (globalThis.__linerSyncing ??= new Set<number>());

/**
 * Reads a member's new plays and adds them to their album counts. `force` skips the wait between
 * syncs (Sync now, and the first sync after linking).
 */
export async function syncListening(userId: number, { force = false } = {}): Promise<void> {
  if (syncing.has(userId)) return;
  syncing.add(userId);
  try {
    const link = await get<{ service: ListenService; username: string; cursor: number; synced_at: string | null }>(
      "SELECT service, username, cursor, synced_at FROM listening_links WHERE user_id = ?",
      userId,
    );
    if (!link) return;
    if (!force && link.synced_at && Date.now() - Date.parse(link.synced_at) < SYNC_EVERY_MINUTES * 60_000) return;

    const now = Math.floor(Date.now() / 1000);
    const since = Math.max(link.cursor || now - FIRST_SYNC_DAYS * DAY, now - MAX_LOOKBACK_DAYS * DAY);
    const read = link.service === "listenbrainz" ? await readListenbrainz(link.username, since) : await readLastfm(link.username, since);
    if ("error" in read) {
      await run("UPDATE listening_links SET synced_at = ?, error = ? WHERE user_id = ?", new Date().toISOString(), read.error, userId);
      return;
    }
    await matchNames(read.plays);
    const ids = [...new Set(read.plays.flatMap((p) => (p.albumId ? [p.albumId] : [])))];
    if (!(await ensureAlbums(ids))) {
      // Keep the place, so these plays are read again next time
      await run("UPDATE listening_links SET error = ? WHERE user_id = ?", "MusicBrainz is busy. We’ll finish reading your plays soon.", userId);
      return;
    }
    await savePlays(userId, read.plays);
    await run(
      "UPDATE listening_links SET cursor = ?, synced_at = ?, error = NULL WHERE user_id = ?",
      read.newest, new Date().toISOString(), userId,
    );
  } catch (e) {
    console.error("Listening sync failed", e);
    await run("UPDATE listening_links SET error = ? WHERE user_id = ?", "Something went wrong reading your plays. We’ll try again soon.", userId).catch(() => undefined);
  } finally {
    syncing.delete(userId);
  }
}

export const isSyncing = (userId: number) => syncing.has(userId);

/* ---------- Suggestions ---------- */

export type PlaySuggestion = {
  id: string;
  title: string;
  artist_credit: string;
  first_release_date: string;
  plays: number;
  song_count: number;
  last_played: string;
  has_logged: number;
  rating: number | null;
  liked: number | null;
};

/**
 * Albums the member has been playing and hasn't logged since they started: at least four
 * different songs (or three plays of an EP), so a few tracks heard on a playlist or the radio
 * don't count; not dismissed, and played in the last three weeks.
 */
export const playSuggestions = (userId: number, limit = 5) =>
  all<PlaySuggestion>(
    `SELECT a.id, a.title, a.artist_credit, a.first_release_date, p.plays, p.song_count, p.last_played,
            EXISTS (SELECT 1 FROM logs l WHERE l.user_id = p.user_id AND l.album_id = p.album_id) AS has_logged,
            r.rating, r.liked
       FROM album_plays p
       JOIN albums a ON a.id = p.album_id
       LEFT JOIN ratings r ON r.user_id = p.user_id AND r.album_id = p.album_id
      WHERE p.user_id = ? AND p.last_played >= ? AND p.dismissed_at IS NULL
        AND a.primary_type != 'Single'
        AND (p.song_count >= 4 OR (p.plays >= 3 AND a.primary_type = 'EP'))
        AND NOT EXISTS (
          SELECT 1 FROM logs l WHERE l.user_id = p.user_id AND l.album_id = p.album_id AND l.listened_on >= substr(p.first_played, 1, 10)
        )
      ORDER BY p.last_played DESC
      LIMIT ?`,
    userId, new Date(Date.now() - SUGGEST_DAYS * DAY * 1000).toISOString(), limit,
  );
