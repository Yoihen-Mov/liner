import { albumTier, matchTier, normalize } from "./match";

/**
 * How search ranks, shared by the browser (instant results from the popular-music index) and the
 * server (Liner's catalog and MusicBrainz), so both put things in the same order: how well the
 * name matches what was typed (whole name, start of the name, start of a word), plus how much it's
 * played, plus how often it's logged on Liner. Pure functions: no database, no network.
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
export const EMPTY_RESULTS: CatalogResults = { artists: [], artistAlbums: null, albums: [], lead: "albums" };

export type Popularity = { listens: number; users: number };
export type ArtistCandidate = {
  id: string;
  name: string;
  disambiguation?: string;
  type?: string | null;
  country?: string | null;
  /** MusicBrainz's text-match score, 0–100 */
  score?: number;
  aliases?: { name: string }[];
  /** Plays saved by the catalog pre-load */
  listens?: number;
};
export type AlbumCandidate = {
  id: string;
  title: string;
  artist: string;
  artistId: string | null;
  year: string;
  type: string;
  secondary?: string[];
  listens?: number;
  logs?: number;
};

const TIER_WEIGHT = 0.9;
// An artist's plays add up across all their records, so an artist needs a clear lead to go first
const ARTIST_HANDICAP = 0.6;
const MINOR_TYPES = new Set(["Live", "Compilation", "Remix", "DJ-mix", "Demo", "Interview", "Spokenword", "Audiobook"]);

/**
 * Plays on a log scale: a few hundred ≈ 2, an artist everyone knows ≈ 6–7. Uses ListenBrainz's
 * live numbers when there are some, otherwise the play count saved by the pre-load.
 */
export function fame(p: Popularity | undefined, savedListens = 0) {
  const live = p && (p.listens || p.users) ? 0.5 * Math.log10(p.listens + 1) + 0.5 * Math.log10(p.users + 1) : 0;
  // Saved counts are plays only; about 60 plays per listener puts them on the same scale
  const saved = savedListens ? Math.max(0, Math.log10(savedListens + 1) - 0.9) : 0;
  return Math.max(live, saved);
}

/** `q` is normalized (see match.ts). */
export function rankArtists<T extends ArtistCandidate>(found: T[], q: string, pop?: Map<string, Popularity>) {
  return found
    .map((a) => {
      // An alias counts a step less than the name: Brian Tyler lists plain "Tyler" as an alias,
      // but "ye" should still find Kanye West
      const tier = Math.max(matchTier(a.name, q), ...(a.aliases ?? []).map((al) => matchTier(al.name, q) - 1));
      return { a, tier, rank: fame(pop?.get(a.id), a.listens) + TIER_WEIGHT * tier + 0.3 * ((a.score ?? 0) / 100) };
    })
    .sort((x, y) => y.rank - x.rank);
}

/** `q` is normalized (see match.ts). */
export function rankAlbums<T extends AlbumCandidate>(found: T[], q: string, pop?: Map<string, Popularity>) {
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

export type RankedArtists = ReturnType<typeof rankArtists<ArtistCandidate>>;
export type RankedAlbums = ReturnType<typeof rankAlbums<AlbumCandidate>>;

/** Whether the search is for an artist (lead with them and their albums) or for albums. */
export function leadOf(artists: RankedArtists, albums: RankedAlbums): CatalogResults["lead"] {
  const best = artists[0];
  return best && best.tier > 0 && best.rank - ARTIST_HANDICAP > (albums[0]?.rank ?? 0) ? "artists" : "albums";
}

const artistSub = (a: ArtistCandidate) => a.disambiguation || [a.type, a.country].filter(Boolean).join(" · ") || "Artist";
export const toAlbumHit = (g: { id: string; title: string; artist: string; year: string; type: string }): AlbumHit => ({
  id: g.id,
  title: g.title,
  artist: g.artist,
  year: g.year,
  type: g.type,
});

/**
 * What the search box shows. `top` is the leading artist's most played albums (when the lead is
 * an artist); without it, their albums among the matches stand in.
 */
export function assemble(artists: RankedArtists, albums: RankedAlbums, lead: CatalogResults["lead"], top: AlbumHit[] = []): CatalogResults {
  const best = artists[0];
  let artistAlbums: CatalogResults["artistAlbums"] = null;
  if (lead === "artists" && best) {
    let list = top.length ? top : albums.filter((x) => x.g.artistId === best.a.id).map((x) => toAlbumHit(x.g));
    // Reissues and compilations often share a title ("Frank Sinatra" five times): keep the most played
    const titles = new Set<string>();
    list = list.filter((a) => !titles.has(normalize(a.title)) && titles.add(normalize(a.title))).slice(0, 6);
    if (list.length) artistAlbums = { artist: { id: best.a.id, name: best.a.name, sub: artistSub(best.a) }, albums: list };
  }
  const shown = new Set(artistAlbums?.albums.map((a) => a.id));
  return {
    artists: artists.slice(0, 4).map(({ a }) => ({ id: a.id, name: a.name, sub: artistSub(a) })),
    artistAlbums,
    // Under an artist and their albums, fewer other albums are needed
    albums: albums.filter((x) => !shown.has(x.g.id)).slice(0, artistAlbums ? 5 : 8).map((x) => toAlbumHit(x.g)),
    lead,
  };
}

/**
 * Whether results already answer the search, so the slow MusicBrainz search can wait for the
 * person to ask: the first result's name starts with what was typed (or is it).
 */
export function confident(r: CatalogResults, q: string): boolean {
  if (r.lead === "artists" && r.artists[0]) return matchTier(r.artists[0].name, q) >= 2;
  const a = r.albums[0];
  return !!a && albumTier(a.title, a.artist, q) >= 2;
}
