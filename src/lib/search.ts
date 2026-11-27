import "server-only";
import { searchArtists, searchReleaseGroups, type CatalogHit, type MbArtistHit } from "./musicbrainz";
import { albumPopularity, artistPopularity, topAlbumsForArtist, type Popularity } from "./listenbrainz";
import { all } from "./db";

/**
 * The search box's catalog search. MusicBrainz finds candidates by text but knows nothing about
 * popularity, so "tyler" brings back a page of obscure Tylers. Candidates are re-ranked by how
 * well the name matches what was typed (whole name, start of the name, start of a word) and by
 * how much they're played on ListenBrainz, so the artist or album people mean comes first.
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

/** Lowercase, without accents or punctuation: "Tyler, The Creator" → "tyler the creator". */
export const normalize = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * How well a name matches the search: 3 the whole name, 2 the start of the name (ignoring a
 * leading "the"), 1 every word typed starts a word of the name, 0 a looser match MusicBrainz made
 * (an alias, another field).
 */
function matchTier(name: string, q: string): number {
  const n = normalize(name);
  if (!n) return 0;
  if (n === q || n === `the ${q}`) return 3;
  if (n.startsWith(q) || n.startsWith(`the ${q}`)) return 2;
  const words = n.split(" ");
  return q.split(" ").every((w) => words.some((x) => x.startsWith(w))) ? 1 : 0;
}

/** Listens and listeners on a log scale: a few hundred plays ≈ 2, an artist everyone knows ≈ 6–7. */
const fame = (p?: Popularity) => (p ? 0.5 * Math.log10(p.listens + 1) + 0.5 * Math.log10(p.users + 1) : 0);

const TIER_WEIGHT = 0.9;
// An artist's plays add up across all their records, so an artist needs a clear lead to go first
const ARTIST_HANDICAP = 0.6;
const MINOR_TYPES = new Set(["Live", "Compilation", "Remix", "DJ-mix", "Demo", "Interview", "Spokenword", "Audiobook"]);

/** MusicBrainz (Lucene) queries: every word must match, and the last may be half typed. */
function luceneQueries(words: string[]) {
  const last = words.length - 1;
  const term = (w: string, i: number) => (i === last && w.length >= 2 ? `(${w} OR ${w}*)` : w);
  const all = words.map(term).join(" AND ");
  return {
    artist: `artist:(${all}) OR alias:(${all})`,
    // Each word in the title or the artist, so "tyler igor" finds IGOR. Title matches weigh more,
    // or "blonde" fills the candidates with Blonde Redhead's records and misses Frank Ocean's Blonde
    album: words.map((w, i) => `(releasegroup:${term(w, i)}^3 OR artist:${term(w, i)})`).join(" AND "),
  };
}

const artistSub = (a: MbArtistHit) => a.disambiguation || [a.type, a.country].filter(Boolean).join(" · ") || "Artist";

/**
 * Matching artists and albums already in Liner's catalog. MusicBrainz returns at most 100 of the
 * 7,800 artists matching "frank", and Frank Ocean isn't among them; anyone already opened on
 * Liner is always a candidate. Only rows where every word typed starts a word are kept.
 */
async function localCandidates(q: string): Promise<{ artists: MbArtistHit[]; albums: CatalogHit[] }> {
  const first = q.split(" ")[0];
  const [artists, albums] = await Promise.all([
    all<{ id: string; name: string; disambiguation: string; type: string; country: string }>(
      "SELECT id, name, disambiguation, type, country FROM artists WHERE name LIKE ?1 || '%' OR name LIKE '% ' || ?1 || '%' LIMIT 100",
      first,
    ),
    all<{ id: string; title: string; artist_credit: string; artist_id: string | null; primary_type: string; secondary_types: string; first_release_date: string }>(
      `SELECT id, title, artist_credit, artist_id, primary_type, secondary_types, first_release_date FROM albums
        WHERE title LIKE ?1 || '%' OR title LIKE '% ' || ?1 || '%' OR artist_credit LIKE ?1 || '%' OR artist_credit LIKE '% ' || ?1 || '%'
        LIMIT 100`,
      first,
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
      }))
      .filter((g) => Math.max(matchTier(g.title, q), matchTier(`${g.artist} ${g.title}`, q), matchTier(`${g.title} ${g.artist}`, q)) > 0),
  };
}

function mergeById<T extends { id: string }>(first: T[], more: T[]): T[] {
  const ids = new Set(first.map((x) => x.id));
  return [...first, ...more.filter((x) => !ids.has(x.id))];
}

// Answers keep for six hours, so the second person to search "tyler" gets it instantly
const CACHE_MS = 6 * 3_600_000;
const cache = new Map<string, { at: number; value: CatalogResults }>();

export async function searchCatalog(raw: string, signal?: AbortSignal): Promise<CatalogResults> {
  const q = normalize(raw);
  const empty: CatalogResults = { artists: [], artistAlbums: null, albums: [], lead: "albums" };
  if (q.length < 2) return empty;
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const lucene = luceneQueries(q.split(" ").slice(0, 6));
  // Both go into MusicBrainz's one-a-second queue now; the album search runs while artists are ranked
  const local = localCandidates(q).catch(() => ({ artists: [], albums: [] }));
  const artistPart = Promise.all([searchArtists(lucene.artist, signal), local]).then(async ([fromMb, mine]) => {
    const found = mergeById(fromMb, mine.artists);
    const pop = await artistPopularity(found.map((a) => a.id), signal);
    const ranked = found
      .map((a) => {
        // An alias counts a step less than the name: Brian Tyler lists plain "Tyler" as an alias,
        // but "ye" should still find Kanye West
        const tier = Math.max(matchTier(a.name, q), ...(a.aliases ?? []).map((al) => matchTier(al.name, q) - 1));
        return { a, tier, rank: fame(pop.get(a.id)) + TIER_WEIGHT * tier + 0.3 * ((a.score ?? 0) / 100) };
      })
      .sort((x, y) => y.rank - x.rank);
    // Start on the likely artist's albums now rather than after the album search; cached for a day
    const top = ranked[0]?.tier ? topAlbumsForArtist(ranked[0].a.id, signal) : Promise.resolve([]);
    return { ranked, top };
  });
  const albumPart = Promise.all([searchReleaseGroups(lucene.album, signal), local]).then(async ([fromMb, mine]) => {
    const found = mergeById(fromMb, mine.albums);
    const pop = await albumPopularity(found.map((g) => g.id), signal);
    return found
      .map((g) => {
        const tier = Math.max(matchTier(g.title, q), matchTier(`${g.artist} ${g.title}`, q), matchTier(`${g.title} ${g.artist}`, q));
        const kind = (g.type === "EP" ? -0.3 : g.type === "Single" ? -0.6 : 0) + ((g.secondary ?? []).some((s) => MINOR_TYPES.has(s)) ? -0.8 : 0);
        return { g, rank: fame(pop.get(g.id)) + TIER_WEIGHT * tier + kind };
      })
      .sort((x, y) => y.rank - x.rank);
  });
  const [artistsFound, albumsFound] = await Promise.allSettled([artistPart, albumPart]);
  if (signal?.aborted) throw signal.reason;
  if (artistsFound.status === "rejected" && albumsFound.status === "rejected") throw artistsFound.reason;
  const artists = artistsFound.status === "fulfilled" ? artistsFound.value.ranked : [];
  const albums = albumsFound.status === "fulfilled" ? albumsFound.value : [];

  const best = artists[0];
  const lead = best && best.tier > 0 && best.rank - ARTIST_HANDICAP > (albums[0]?.rank ?? 0) ? "artists" : "albums";
  const toAlbum = (g: CatalogHit | AlbumHit): AlbumHit => ({ id: g.id, title: g.title, artist: g.artist, year: g.year, type: g.type });

  let artistAlbums: CatalogResults["artistAlbums"] = null;
  if (lead === "artists" && artistsFound.status === "fulfilled") {
    const artist = { id: best.a.id, name: best.a.name, sub: artistSub(best.a) };
    let top: AlbumHit[] = (await artistsFound.value.top).map(toAlbum);
    // ListenBrainz unavailable: fall back to this artist's albums from the album search
    if (!top.length) top = albums.filter((x) => x.g.artistId === best.a.id).map((x) => toAlbum(x.g));
    // Reissues and compilations often share a title ("Frank Sinatra" five times): keep the most played
    const titles = new Set<string>();
    top = top.filter((a) => !titles.has(normalize(a.title)) && titles.add(normalize(a.title))).slice(0, 6);
    if (top.length) artistAlbums = { artist, albums: top };
  }

  const shown = new Set(artistAlbums?.albums.map((a) => a.id));
  const value: CatalogResults = {
    artists: artists.slice(0, 4).map(({ a }) => ({ id: a.id, name: a.name, sub: artistSub(a) })),
    artistAlbums,
    // Under an artist and their albums, fewer other albums are needed
    albums: albums.filter((x) => !shown.has(x.g.id)).slice(0, artistAlbums ? 5 : 8).map((x) => toAlbum(x.g)),
    lead,
  };
  // Keep only complete answers: a half-failed search should be tried again next time
  if (artistsFound.status === "fulfilled" && albumsFound.status === "fulfilled") {
    if (cache.size > 500) cache.clear();
    cache.set(q, { at: Date.now(), value });
  }
  return value;
}
