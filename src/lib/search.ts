import "server-only";
import { searchArtists, searchReleaseGroups, type CatalogHit, type MbArtistHit } from "./musicbrainz";
import { albumPopularity, artistPopularity, topAlbumsForArtist, type Popularity } from "./listenbrainz";
import { prefixRange } from "./catalog-index";
import { albumTier, matchTier, normalize } from "./match";
import { all } from "./db";

/**
 * Search for the search box, in two steps that rank the same way:
 *
 * - searchLiner: Liner's own catalog through its word index, in milliseconds. The catalog is
 *   pre-loaded with the most played artists and their main albums (src/lib/preload.ts), so most
 *   searches are answered here.
 * - searchCatalog: the rest of MusicBrainz, for anything Liner doesn't have yet. MusicBrainz
 *   matches text but knows nothing about popularity ("tyler" brings back a page of obscure
 *   Tylers), so its candidates are re-ranked with ListenBrainz play counts.
 *
 * Ranking: how well the name matches what was typed (whole name, start of the name, start of a
 * word), plus how much it's played, plus how often it's logged on Liner.
 */

export type ArtistHit = { id: string; name: string; sub: string };
export type AlbumHit = { id: string; title: string; artist: string; year: string; type: string };
export type CatalogResults = {
  artists: ArtistHit[];
  /** The best-matching artist's most played albums, when the search looks like it's for that artist. */
  artistAlbums: { artist: ArtistHit; albums: AlbumHit[] } | null;
  albums: AlbumHit[];
  /** Which section answers the search best, so the search box shows it first. */
  lead: "artists" | "albums";
};

const EMPTY: CatalogResults = { artists: [], artistAlbums: null, albums: [], lead: "albums" };

type ArtistCandidate = MbArtistHit & { listens?: number };
type AlbumCandidate = CatalogHit & { listens?: number; logs?: number };

const TIER_WEIGHT = 0.9;
// An artist's plays add up across all their records, so an artist needs a clear lead to go first
const ARTIST_HANDICAP = 0.6;
const MINOR_TYPES = new Set(["Live", "Compilation", "Remix", "DJ-mix", "Demo", "Interview", "Spokenword", "Audiobook"]);

/**
 * Plays on a log scale: a few hundred ≈ 2, an artist everyone knows ≈ 6–7. Uses ListenBrainz's
 * live numbers when there are some, otherwise the play count saved by the pre-load.
 */
function fame(p: Popularity | undefined, savedListens = 0) {
  const live = p && (p.listens || p.users) ? 0.5 * Math.log10(p.listens + 1) + 0.5 * Math.log10(p.users + 1) : 0;
  // Saved counts are plays only; about 60 plays per listener puts them on the same scale
  const saved = savedListens ? Math.max(0, Math.log10(savedListens + 1) - 0.9) : 0;
  return Math.max(live, saved);
}

function rankArtists(found: ArtistCandidate[], q: string, pop?: Map<string, Popularity>) {
  return found
    .map((a) => {
      // An alias counts a step less than the name: Brian Tyler lists plain "Tyler" as an alias,
      // but "ye" should still find Kanye West
      const tier = Math.max(matchTier(a.name, q), ...(a.aliases ?? []).map((al) => matchTier(al.name, q) - 1));
      return { a, tier, rank: fame(pop?.get(a.id), a.listens) + TIER_WEIGHT * tier + 0.3 * ((a.score ?? 0) / 100) };
    })
    .sort((x, y) => y.rank - x.rank);
}

function rankAlbums(found: AlbumCandidate[], q: string, pop?: Map<string, Popularity>) {
  return found
    .map((g) => {
      const kind = (g.type === "EP" ? -0.3 : g.type === "Single" ? -0.6 : 0) + ((g.secondary ?? []).some((s) => MINOR_TYPES.has(s)) ? -0.8 : 0);
      // Logged on Liner breaks ties between similar matches, but never outweighs the artist being searched for
      const logged = g.logs ? Math.min(1, 0.25 * Math.log2(1 + g.logs)) : 0;
      // Matching only through the artist's name ("tyler" → IGOR) counts a step less than the title,
      // so the artist themself comes before their albums
      const tier = matchTier(g.title, q) > 0 ? albumTier(g.title, g.artist, q) : Math.max(0, albumTier(g.title, g.artist, q) - 1);
      return { g, rank: fame(pop?.get(g.id), g.listens) + TIER_WEIGHT * tier + kind + logged };
    })
    .sort((x, y) => y.rank - x.rank);
}

const artistSub = (a: MbArtistHit) => a.disambiguation || [a.type, a.country].filter(Boolean).join(" · ") || "Artist";
const toAlbum = (g: { id: string; title: string; artist: string; year: string; type: string }): AlbumHit => ({
  id: g.id,
  title: g.title,
  artist: g.artist,
  year: g.year,
  type: g.type,
});

/** Turns ranked candidates into what the search box shows. `topOf` finds the leading artist's most played albums. */
async function present(
  artists: ReturnType<typeof rankArtists>,
  albums: ReturnType<typeof rankAlbums>,
  topOf: (artistId: string) => Promise<AlbumHit[]>,
): Promise<CatalogResults> {
  const best = artists[0];
  const lead = best && best.tier > 0 && best.rank - ARTIST_HANDICAP > (albums[0]?.rank ?? 0) ? "artists" : "albums";
  let artistAlbums: CatalogResults["artistAlbums"] = null;
  if (lead === "artists") {
    let top = await topOf(best.a.id);
    if (!top.length) top = albums.filter((x) => x.g.artistId === best.a.id).map((x) => toAlbum(x.g));
    // Reissues and compilations often share a title ("Frank Sinatra" five times): keep the most played
    const titles = new Set<string>();
    top = top.filter((a) => !titles.has(normalize(a.title)) && titles.add(normalize(a.title))).slice(0, 6);
    if (top.length) artistAlbums = { artist: { id: best.a.id, name: best.a.name, sub: artistSub(best.a) }, albums: top };
  }
  const shown = new Set(artistAlbums?.albums.map((a) => a.id));
  return {
    artists: artists.slice(0, 4).map(({ a }) => ({ id: a.id, name: a.name, sub: artistSub(a) })),
    artistAlbums,
    // Under an artist and their albums, fewer other albums are needed
    albums: albums.filter((x) => !shown.has(x.g.id)).slice(0, artistAlbums ? 5 : 8).map((x) => toAlbum(x.g)),
    lead,
  };
}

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

/** Instant results from Liner's own catalog: no network, a few hundred rows read at most. */
export async function searchLiner(raw: string): Promise<CatalogResults> {
  const q = normalize(raw);
  if (q.length < 2) return EMPTY;
  const found = await fromIndex(q);
  return present(rankArtists(found.artists, q), rankAlbums(found.albums, q), savedTopAlbums);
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
  if (q.length < 2) return EMPTY;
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

  const value = await present(
    artistsFound.status === "fulfilled" ? artistsFound.value.ranked : [],
    albumsFound.status === "fulfilled" ? albumsFound.value : [],
    async (artistId) => {
      const fromLb = artistsFound.status === "fulfilled" ? (await artistsFound.value.top).map(toAlbum) : [];
      return fromLb.length ? fromLb : savedTopAlbums(artistId).catch(() => []);
    },
  );
  // Keep only complete answers: a half-failed search should be tried again next time
  if (artistsFound.status === "fulfilled" && albumsFound.status === "fulfilled") {
    if (cache.size > 500) cache.clear();
    cache.set(q, { at: Date.now(), value });
  }
  return value;
}
