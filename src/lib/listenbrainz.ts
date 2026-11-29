import "server-only";
import { USER_AGENT } from "./site";

/**
 * ListenBrainz, MusicBrainz's sister project, counts listens per artist and album under the same
 * MusicBrainz ids. Search uses those counts to put the artist or album people mean first.
 * Everything here is best effort: if ListenBrainz is slow or refuses, search ranks by text match alone.
 * LISTENBRAINZ_TOKEN (optional, free from listenbrainz.org/settings) is sent when set, in case
 * ListenBrainz starts asking for one on these endpoints too.
 */
const BASE = "https://api.listenbrainz.org/1";
const DAY = 86_400_000;
const TIMEOUT = 4000;

export type Popularity = { listens: number; users: number };
export type TopAlbum = {
  id: string;
  title: string;
  /** The full credit, e.g. "JAY-Z & Kanye West" */
  artist: string;
  /** The first credited artist, whom the album is filed under */
  artistId: string;
  artistName: string;
  date: string;
  year: string;
  type: string;
  listens: number;
};

type Cached<T> = Map<string, { at: number; value: T }>;
const artistCache: Cached<Popularity> = new Map();
const albumCache: Cached<Popularity> = new Map();
const topCache: Cached<TopAlbum[]> = new Map();

// ListenBrainz allows 30 requests per 10 seconds per address and says how many are left in each reply
const budget = { remaining: 30, resetAt: 0 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type LbOptions = {
  signal?: AbortSignal;
  /** The catalog pre-load: waits for the rate-limit window rather than eat into what searches need. */
  background?: boolean;
  timeout?: number;
};

/** One request within ListenBrainz's rate limit. The response whatever its status, or null if ListenBrainz didn't answer. */
async function lbFetch(path: string, body?: unknown, { signal, background = false, timeout = TIMEOUT }: LbOptions = {}): Promise<Response | null> {
  if (background && budget.remaining < 10 && Date.now() < budget.resetAt) await sleep(budget.resetAt - Date.now() + 200);
  const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (process.env.LISTENBRAINZ_TOKEN) headers.Authorization = `Token ${process.env.LISTENBRAINZ_TOKEN}`;
  const limit = AbortSignal.timeout(timeout);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
    const left = Number(res.headers.get("x-ratelimit-remaining"));
    const resetIn = Number(res.headers.get("x-ratelimit-reset-in"));
    if (Number.isFinite(left) && res.headers.has("x-ratelimit-remaining")) budget.remaining = left;
    if (Number.isFinite(resetIn) && res.headers.has("x-ratelimit-reset-in")) budget.resetAt = Date.now() + resetIn * 1000;
    if (res.status === 429 && background) {
      await sleep(Math.max(1000, budget.resetAt - Date.now() + 200));
      return lbFetch(path, body, { signal, background, timeout });
    }
    return res;
  } catch {
    return null;
  }
}

async function lb<T>(path: string, body?: unknown, options: LbOptions = {}): Promise<T | null> {
  const res = await lbFetch(path, body, options);
  try {
    return res?.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** ListenBrainz keeps its site-wide top 1000 for each of these spans; together they also catch new releases. */
export type StatsRange = "all_time" | "year" | "half_yearly" | "month";
export type TopArtist = { id: string; name: string; listens: number };
export type TopListAlbum = { id: string; title: string; artist: string; artistIds: string[]; listens: number };

/** The 1000 most played artists on ListenBrainz over a span. Null if unavailable. */
export async function topArtists(range: StatsRange): Promise<TopArtist[] | null> {
  const data = await lb<{ payload?: { artists?: { artist_mbid?: string | null; artist_name?: string; listen_count?: number }[] } }>(
    `/stats/sitewide/artists?range=${range}&count=1000`,
    undefined,
    { background: true, timeout: 30_000 },
  );
  const rows = data?.payload?.artists;
  if (!Array.isArray(rows)) return null;
  return rows.flatMap((a) => (a.artist_mbid && a.artist_name ? [{ id: a.artist_mbid, name: a.artist_name, listens: Number(a.listen_count ?? 0) }] : []));
}

/** The 1000 most played albums (and singles) on ListenBrainz over a span. Null if unavailable. */
export async function topReleaseGroups(range: StatsRange): Promise<TopListAlbum[] | null> {
  type Row = { release_group_mbid?: string | null; release_group_name?: string; artist_name?: string; artist_mbids?: string[] | null; listen_count?: number };
  const data = await lb<{ payload?: { release_groups?: Row[] } }>(`/stats/sitewide/release-groups?range=${range}&count=1000`, undefined, {
    background: true,
    timeout: 30_000,
  });
  const rows = data?.payload?.release_groups;
  if (!Array.isArray(rows)) return null;
  return rows.flatMap((r) =>
    r.release_group_mbid && r.release_group_name
      ? [{ id: r.release_group_mbid, title: r.release_group_name, artist: r.artist_name ?? "", artistIds: r.artist_mbids ?? [], listens: Number(r.listen_count ?? 0) }]
      : [],
  );
}

function fresh<T>(cache: Cached<T>, id: string): T | undefined {
  const hit = cache.get(id);
  return hit && Date.now() - hit.at < DAY ? hit.value : undefined;
}

function remember<T>(cache: Cached<T>, id: string, value: T) {
  if (cache.size > 20_000) cache.clear();
  cache.set(id, { at: Date.now(), value });
}

async function popularity(kind: "artist" | "release-group", ids: string[], cache: Cached<Popularity>, signal?: AbortSignal) {
  const out = new Map<string, Popularity>();
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const known = fresh(cache, id);
    if (known) out.set(id, known);
    else missing.push(id);
  }
  if (!missing.length) return out;
  const [listKey, idKey] = kind === "artist" ? ["artist_mbids", "artist_mbid"] : ["release_group_mbids", "release_group_mbid"];
  const rows = await lb<Record<string, unknown>[]>(`/popularity/${kind}`, { [listKey]: missing }, { signal });
  if (!Array.isArray(rows)) return out; // unavailable: rank without it, and ask again next time
  const found = new Map(rows.map((r) => [String(r[idKey]), { listens: Number(r.total_listen_count ?? 0), users: Number(r.total_user_count ?? 0) }]));
  for (const id of missing) {
    const p = found.get(id) ?? { listens: 0, users: 0 };
    remember(cache, id, p);
    out.set(id, p);
  }
  return out;
}

export const artistPopularity = (ids: string[], signal?: AbortSignal) => popularity("artist", ids, artistCache, signal);
export const albumPopularity = (ids: string[], signal?: AbortSignal) => popularity("release-group", ids, albumCache, signal);

type TopRow = {
  release_group_mbid?: string;
  total_listen_count?: number | null;
  release_group?: { name?: string; date?: string | null; type?: string | null };
  artist?: { name?: string; artists?: { artist_mbid?: string; name?: string }[] };
};

/**
 * An artist's albums and EPs, most played first. Empty when ListenBrainz can't say; null too when
 * `background` (the pre-load), so it can tell "no albums" from "try again later".
 */
export async function topAlbumsForArtist(artistId: string, signal?: AbortSignal): Promise<TopAlbum[]>;
export async function topAlbumsForArtist(artistId: string, signal: AbortSignal | undefined, background: true): Promise<TopAlbum[] | null>;
export async function topAlbumsForArtist(artistId: string, signal?: AbortSignal, background = false): Promise<TopAlbum[] | null> {
  const known = fresh(topCache, artistId);
  if (known) return known;
  const rows = await lb<TopRow[]>(`/popularity/top-release-groups-for-artist/${artistId}`, undefined, {
    signal,
    background,
    timeout: background ? 30_000 : TIMEOUT,
  });
  if (!Array.isArray(rows)) return background ? null : [];
  // The list also has albums the artist only features on (Frank Ocean's includes Tyler's Flower
  // Boy): keep the ones credited to them, filed under the first credited artist
  const credited = (r: TopRow) => (r.artist?.artists ?? []).filter((a) => a.artist_mbid && a.name) as { artist_mbid: string; name: string }[];
  const albums = rows
    .filter((r) => r.release_group_mbid && r.release_group?.name && ["Album", "EP"].includes(r.release_group.type ?? ""))
    .filter((r) => credited(r).some((a) => a.artist_mbid === artistId))
    .map((r) => ({
      id: r.release_group_mbid!,
      title: r.release_group!.name!,
      artist: r.artist?.name ?? "",
      artistId: credited(r)[0].artist_mbid,
      artistName: credited(r)[0].name,
      date: r.release_group!.date ?? "",
      year: (r.release_group!.date ?? "").slice(0, 4),
      type: r.release_group!.type ?? "Album",
      listens: Number(r.total_listen_count ?? 0),
    }))
    .sort((a, b) => b.listens - a.listens)
    .slice(0, 30); // plenty for search; keeps the day-long cache small
  remember(topCache, artistId, albums);
  return albums;
}

/* ---------- A member's own listens (listening sync) ---------- */

export type LbListen = {
  listened_at: number;
  track_metadata: {
    artist_name?: string;
    track_name?: string;
    release_name?: string;
    additional_info?: { release_group_mbid?: string };
    mbid_mapping?: { release_group_mbid?: string; recording_name?: string } | null;
  };
};

/** Whether a ListenBrainz user exists. Null if ListenBrainz didn't answer. */
export async function listenbrainzUserExists(username: string): Promise<boolean | null> {
  const res = await lbFetch(`/user/${encodeURIComponent(username)}/listen-count`, undefined, { timeout: 8000 });
  if (!res) return null;
  if (res.status === 404) return false;
  return res.ok ? true : null;
}

/**
 * A member's public listens after `since` (unix seconds), at most `pages` × 1000 of them, oldest
 * first. Given a start time, ListenBrainz returns the listens just after it, so each page starts
 * where the last one ended. "missing" when there's no such user; null if ListenBrainz didn't answer.
 */
export async function listenbrainzListens(username: string, since: number, pages = 5): Promise<LbListen[] | "missing" | null> {
  const listens: LbListen[] = [];
  let from = since;
  for (let page = 0; page < pages; page++) {
    const res = await lbFetch(`/user/${encodeURIComponent(username)}/listens?count=1000&min_ts=${from}`, undefined, { background: true, timeout: 15_000 });
    if (!res) return null;
    if (res.status === 404) return "missing";
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { payload?: { listens?: LbListen[] } } | null;
    const batch = data?.payload?.listens ?? [];
    listens.push(...batch);
    if (batch.length < 1000) break;
    from = Math.max(...batch.map((l) => l.listened_at));
  }
  return listens.sort((a, b) => a.listened_at - b.listened_at);
}
