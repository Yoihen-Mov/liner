import "server-only";
import { searchArtists, searchReleaseGroups } from "./musicbrainz";
import { albumPopularity, artistPopularity, topAlbumsForArtist } from "./listenbrainz";
import { prefixRange } from "./catalog-index";
import { albumTier, matchTier, normalize } from "./match";
import {
  EMPTY_RESULTS,
  assemble,
  leadOf,
  rankAlbums,
  rankArtists,
  toAlbumHit,
  type AlbumCandidate,
  type AlbumHit,
  type ArtistCandidate,
  type CatalogResults,
} from "./rank";
import { all } from "./db";

export type { AlbumHit, ArtistHit, CatalogResults } from "./rank";

/**
 * The server's side of search (the browser answers most typing itself from the popular-music
 * index; see src/lib/browser-search.ts). Two steps that rank the same way (src/lib/rank.ts):
 *
 * - searchLiner: Liner's own catalog through its word index, a few hundred rows read at most.
 * - searchCatalog: the rest of MusicBrainz, for anything Liner doesn't have yet. MusicBrainz
 *   matches text but knows nothing about popularity ("tyler" brings back a page of obscure
 *   Tylers), so its candidates are re-ranked with ListenBrainz play counts.
 */

/* ---------- Liner's own catalog ---------- */

/**
 * Artists and albums in Liner's catalog with a word starting with the longest word typed, most
 * played first, keeping those where every word typed matches. Reads only index rows in range.
 */
async function fromIndex(q: string): Promise<{ artists: ArtistCandidate[]; albums: AlbumCandidate[] }> {
  const key = q.split(" ").reduce((a, b) => (b.length > a.length ? b : a));
  if (key.length < 2) return { artists: [], albums: [] };
  const [from, to] = prefixRange(key);
  const [artists, albums] = await Promise.all([
    all<{ id: string; name: string; disambiguation: string; type: string; country: string; listens: number }>(
      `SELECT DISTINCT ar.id, ar.name, ar.disambiguation, ar.type, ar.country, ar.listens
         FROM search_terms t JOIN artists ar ON ar.id = t.id
        WHERE t.kind = 'artist' AND t.term >= ? AND t.term < ?
        ORDER BY ar.listens DESC LIMIT 100`,
      from, to,
    ),
    all<{ id: string; title: string; artist_credit: string; artist_id: string | null; primary_type: string; secondary_types: string; first_release_date: string; listens: number; logs: number }>(
      `SELECT DISTINCT a.id, a.title, a.artist_credit, a.artist_id, a.primary_type, a.secondary_types, a.first_release_date, a.listens,
              (SELECT COUNT(*) FROM logs l WHERE l.album_id = a.id) AS logs
         FROM search_terms t JOIN albums a ON a.id = t.id
        WHERE t.kind = 'album' AND t.term >= ? AND t.term < ?
        ORDER BY a.listens DESC LIMIT 200`,
      from, to,
    ),
  ]);
  return {
    artists: artists.filter((a) => matchTier(a.name, q) > 0),
    albums: albums
      .map((a) => ({
        id: a.id,
        title: a.title,
        artist: a.artist_credit,
        artistId: a.artist_id,
        year: a.first_release_date.slice(0, 4),
        type: a.primary_type,
        secondary: a.secondary_types ? a.secondary_types.split(", ") : [],
        listens: a.listens,
        logs: a.logs,
      }))
      .filter((g) => albumTier(g.title, g.artist, q) > 0),
  };
}

/** An artist's albums and EPs in Liner's catalog, most played first. */
async function savedTopAlbums(artistId: string): Promise<AlbumHit[]> {
  const rows = await all<{ id: string; title: string; artist_credit: string; first_release_date: string; primary_type: string }>(
    `SELECT id, title, artist_credit, first_release_date, primary_type FROM albums
      WHERE artist_id = ? AND primary_type IN ('Album', 'EP', '') AND secondary_types = ''
      ORDER BY listens DESC, first_release_date DESC LIMIT 12`,
    artistId,
  );
  return rows.map((r) => ({ id: r.id, title: r.title, artist: r.artist_credit, year: r.first_release_date.slice(0, 4), type: r.primary_type }));
}

/** Results from Liner's own catalog: a few hundred rows read at most, no outside service. */
export async function searchLiner(raw: string): Promise<CatalogResults> {
  const q = normalize(raw);
  if (q.length < 2) return EMPTY_RESULTS;
  const found = await fromIndex(q);
  const artists = rankArtists(found.artists, q);
  const albums = rankAlbums(found.albums, q);
  const lead = leadOf(artists, albums);
  return assemble(artists, albums, lead, lead === "artists" ? await savedTopAlbums(artists[0].a.id) : []);
}

/* ---------- The popular-music index for the browser ---------- */

/**
 * The most played artists and albums in Liner's catalog, packed small for the browser to search
 * as you type (src/lib/browser-search.ts):
 *   a: [id, name, plays]                                   artists
 *   g: [id, title, artist credit, artist (index into a, or -1), year, "A" album / "E" EP, plays]
 * Ids are MusicBrainz UUIDs in base64url (22 characters instead of 36). Built at most every six
 * hours and kept in memory: Turso bills by rows read, and this reads a few thousand.
 */
export type BrowserIndex = { v: 1; at: string; a: [string, string, number][]; g: [string, string, string, number, string, "A" | "E", number][] };

const INDEX_ARTISTS = 3000;
// About 50 bytes compressed each: 5,000 keeps the download near 250 KB
const INDEX_ALBUMS = 5000;
const INDEX_MS = 6 * 3_600_000;
let browserIndex: { at: number; value: Promise<BrowserIndex> } | null = null;

const packId = (uuid: string) => Buffer.from(uuid.replace(/-/g, ""), "hex").toString("base64url");

export function getBrowserIndex(): Promise<BrowserIndex> {
  if (!browserIndex || Date.now() - browserIndex.at > INDEX_MS) {
    const value = (async (): Promise<BrowserIndex> => {
      const [artists, albums] = await Promise.all([
        all<{ id: string; name: string; listens: number }>(
          "SELECT id, name, listens FROM artists WHERE listens > 0 ORDER BY listens DESC LIMIT ?",
          INDEX_ARTISTS,
        ),
        all<{ id: string; title: string; artist_credit: string; artist_id: string | null; first_release_date: string; primary_type: string; listens: number }>(
          `SELECT id, title, artist_credit, artist_id, first_release_date, primary_type, listens FROM albums
            WHERE listens > 0 AND primary_type IN ('Album', 'EP') AND secondary_types = ''
            ORDER BY listens DESC LIMIT ?`,
          INDEX_ALBUMS,
        ),
      ]);
      const position = new Map(artists.map((a, i) => [a.id, i]));
      return {
        v: 1,
        at: new Date().toISOString(),
        a: artists.map((a) => [packId(a.id), a.name, a.listens]),
        g: albums.map((g) => [
          packId(g.id),
          g.title,
          g.artist_credit,
          g.artist_id ? (position.get(g.artist_id) ?? -1) : -1,
          g.first_release_date.slice(0, 4),
          g.primary_type === "EP" ? "E" : "A",
          g.listens,
        ]),
      };
    })();
    browserIndex = { at: Date.now(), value };
    value.catch(() => (browserIndex = null)); // try again on the next request
  }
  return browserIndex.value;
}

/* ---------- All of MusicBrainz ---------- */

/** MusicBrainz (Lucene) queries: every word must match, and the last may be half typed. */
function luceneQueries(words: string[]) {
  const last = words.length - 1;
  const term = (w: string, i: number) => (i === last && w.length >= 2 ? `(${w} OR ${w}*)` : w);
  const every = words.map(term).join(" AND ");
  return {
    artist: `artist:(${every}) OR alias:(${every})`,
    // Each word in the title or the artist, so "tyler igor" finds IGOR. Title matches weigh more,
    // or "blonde" fills the candidates with Blonde Redhead's records and misses Frank Ocean's Blonde
    album: words.map((w, i) => `(releasegroup:${term(w, i)}^3 OR artist:${term(w, i)})`).join(" AND "),
  };
}

function mergeById<T extends { id: string }>(first: T[], more: T[]): T[] {
  const ids = new Set(first.map((x) => x.id));
  return [...first, ...more.filter((x) => !ids.has(x.id))];
}

// Answers keep for six hours, so the second person to search "tyler" gets it instantly
const CACHE_MS = 6 * 3_600_000;
const cache = new Map<string, { at: number; value: CatalogResults }>();

/**
 * MusicBrainz's candidates plus Liner's own (MusicBrainz returns at most 100 of the 7,800 artists
 * matching "frank", without Frank Ocean), re-ranked with ListenBrainz play counts.
 */
export async function searchCatalog(raw: string, signal?: AbortSignal): Promise<CatalogResults> {
  const q = normalize(raw);
  if (q.length < 2) return EMPTY_RESULTS;
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const lucene = luceneQueries(q.split(" ").slice(0, 6));
  const local = fromIndex(q).catch(() => ({ artists: [] as ArtistCandidate[], albums: [] as AlbumCandidate[] }));
  // Both go into MusicBrainz's one-a-second queue now; the album search runs while artists are ranked
  const artistPart = Promise.all([searchArtists(lucene.artist, signal), local]).then(async ([fromMb, mine]) => {
    const found = mergeById<ArtistCandidate>(mine.artists, fromMb);
    const ranked = rankArtists(found, q, await artistPopularity(found.map((a) => a.id), signal));
    // Start on the likely artist's albums now rather than after the album search; cached for a day
    const top = ranked[0]?.tier ? topAlbumsForArtist(ranked[0].a.id, signal) : Promise.resolve([]);
    return { ranked, top };
  });
  const albumPart = Promise.all([searchReleaseGroups(lucene.album, signal), local]).then(async ([fromMb, mine]) => {
    const found = mergeById<AlbumCandidate>(mine.albums, fromMb);
    return rankAlbums(found, q, await albumPopularity(found.map((g) => g.id), signal));
  });
  const [artistsFound, albumsFound] = await Promise.allSettled([artistPart, albumPart]);
  if (signal?.aborted) throw signal.reason;
  if (artistsFound.status === "rejected" && albumsFound.status === "rejected") throw artistsFound.reason;

  const artists = artistsFound.status === "fulfilled" ? artistsFound.value.ranked : [];
  const albums = albumsFound.status === "fulfilled" ? albumsFound.value : [];
  const lead = leadOf(artists, albums);
  let top: AlbumHit[] = [];
  if (lead === "artists" && artistsFound.status === "fulfilled") {
    top = (await artistsFound.value.top).map(toAlbumHit);
    if (!top.length) top = await savedTopAlbums(artists[0].a.id).catch(() => []);
  }
  const value = assemble(artists, albums, lead, top);
  // Keep only complete answers: a half-failed search should be tried again next time
  if (artistsFound.status === "fulfilled" && albumsFound.status === "fulfilled") {
    if (cache.size > 500) cache.clear();
    cache.set(q, { at: Date.now(), value });
  }
  return value;
}
