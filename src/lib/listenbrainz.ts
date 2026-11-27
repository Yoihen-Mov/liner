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
export type TopAlbum = { id: string; title: string; artist: string; artistId: string; year: string; type: string; listens: number };

type Cached<T> = Map<string, { at: number; value: T }>;
const artistCache: Cached<Popularity> = new Map();
const albumCache: Cached<Popularity> = new Map();
const topCache: Cached<TopAlbum[]> = new Map();

async function lb<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T | null> {
  const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (process.env.LISTENBRAINZ_TOKEN) headers.Authorization = `Token ${process.env.LISTENBRAINZ_TOKEN}`;
  const timeout = AbortSignal.timeout(TIMEOUT);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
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
  const rows = await lb<Record<string, unknown>[]>(`/popularity/${kind}`, { [listKey]: missing }, signal);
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
  artist?: { name?: string };
};

/** An artist's albums and EPs, most played first. Empty when ListenBrainz can't say. */
export async function topAlbumsForArtist(artistId: string, signal?: AbortSignal): Promise<TopAlbum[]> {
  const known = fresh(topCache, artistId);
  if (known) return known;
  const rows = await lb<TopRow[]>(`/popularity/top-release-groups-for-artist/${artistId}`, undefined, signal);
  if (!Array.isArray(rows)) return [];
  const albums = rows
    .filter((r) => r.release_group_mbid && r.release_group?.name && ["Album", "EP"].includes(r.release_group.type ?? ""))
    .map((r) => ({
      id: r.release_group_mbid!,
      title: r.release_group!.name!,
      artist: r.artist?.name ?? "",
      artistId,
      year: (r.release_group!.date ?? "").slice(0, 4),
      type: r.release_group!.type ?? "Album",
      listens: Number(r.total_listen_count ?? 0),
    }))
    .sort((a, b) => b.listens - a.listens);
  remember(topCache, artistId, albums);
  return albums;
}
