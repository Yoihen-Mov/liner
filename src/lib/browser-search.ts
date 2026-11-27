import { normalize, tierOf } from "./match";
import { assemble, leadOf, rankAlbums, rankArtists, type AlbumHit, type CatalogResults } from "./rank";

/**
 * Search as you type, in the browser. The search box downloads the popular-music index once
 * (/api/search/popular: the most played few thousand artists and albums, about 200 KB compressed)
 * and answers from it on every keystroke without asking the server, ranked by the same rules as
 * the server (src/lib/rank.ts). The server still adds members and anything rarer.
 */

type Packed = { v: 1; a: [string, string, number][]; g: [string, string, string, number, string, "A" | "E", number][] };
type IndexArtist = { id: string; name: string; listens: number; n: string };
type IndexAlbum = { id: string; title: string; artist: string; artistId: string | null; artistPos: number; year: string; type: string; listens: number; nt: string; na: string };
export type PopularIndex = { artists: IndexArtist[]; albums: IndexAlbum[]; byArtist: Map<number, IndexAlbum[]> };

/** Base64url back to a MusicBrainz UUID. */
function unpackId(packed: string): string {
  const bin = atob(packed.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(packed.length / 4) * 4, "="));
  let hex = "";
  for (let i = 0; i < bin.length; i++) hex += bin.charCodeAt(i).toString(16).padStart(2, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function unpack(p: Packed): PopularIndex {
  const artists = p.a.map(([id, name, listens]) => ({ id: unpackId(id), name, listens, n: normalize(name) }));
  const albums = p.g.map(([id, title, artist, artistPos, year, type, listens]) => ({
    id: unpackId(id),
    title,
    artist,
    artistId: artistPos >= 0 ? artists[artistPos].id : null,
    artistPos,
    year,
    type: type === "E" ? "EP" : "Album",
    listens,
    nt: normalize(title),
    na: normalize(artist),
  }));
  // Most played first, as the server sent them
  const byArtist = new Map<number, IndexAlbum[]>();
  for (const g of albums) {
    if (g.artistPos < 0) continue;
    const list = byArtist.get(g.artistPos);
    if (list) list.push(g);
    else byArtist.set(g.artistPos, [g]);
  }
  return { artists, albums, byArtist };
}

let loading: Promise<PopularIndex | null> | null = null;

/** Downloads and unpacks the index, once per page load (the browser's cache keeps it across visits). */
export function loadPopularIndex(): Promise<PopularIndex | null> {
  loading ??= fetch("/api/search/popular")
    .then((r) => (r.ok ? (r.json() as Promise<Packed>) : null))
    .then((p) => (p?.v === 1 ? unpack(p) : null))
    .catch(() => null)
    .then((index) => {
      if (!index) loading = null; // try again next time the box opens
      return index;
    });
  return loading;
}

/** The ranked answer from the index, in a few milliseconds; null for fewer than two letters. */
export function searchPopular(index: PopularIndex, raw: string): CatalogResults | null {
  const q = normalize(raw);
  if (q.length < 2) return null;
  const typed = q.split(" ");
  // Cheap check first: every word typed appears somewhere in the name
  const near = (n: string) => typed.every((w) => n.includes(w));
  const artists = index.artists.filter((a) => near(a.n) && tierOf(a.n, q) > 0);
  const albums = index.albums.filter((g) => {
    const both = `${g.na} ${g.nt}`;
    return near(both) && Math.max(tierOf(g.nt, q), tierOf(both, q), tierOf(`${g.nt} ${g.na}`, q)) > 0;
  });
  const rankedArtists = rankArtists(artists, q);
  const rankedAlbums = rankAlbums(albums, q);
  const lead = leadOf(rankedArtists, rankedAlbums);
  let top: AlbumHit[] = [];
  if (lead === "artists") {
    const pos = index.artists.indexOf(rankedArtists[0].a as IndexArtist);
    top = (index.byArtist.get(pos) ?? []).slice(0, 12).map((g) => ({ id: g.id, title: g.title, artist: g.artist, year: g.year, type: g.type }));
  }
  return assemble(rankedArtists, rankedAlbums, lead, top);
}
