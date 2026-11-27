import "server-only";
import type { Metadata } from "next";
import { albumStats, getAlbum, getArtist, getList, getMember, getReview } from "./queries";
import { starText, year } from "./format";
import { ensureAlbumQuick } from "./musicbrainz";

/**
 * Page titles and share previews for the detail pages, so albums, artists and reviews read well
 * in search results and in link previews.
 */
const clip = (s: string, n = 155) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export async function albumMeta(id: string): Promise<Metadata> {
  let a = await getAlbum(id);
  // An album's first visit: it isn't in the catalog until the page imports it, so join that import
  if (!a && (await ensureAlbumQuick(id).catch(() => false))) a = await getAlbum(id);
  if (!a) return { title: "Album" };
  const stats = await albumStats(id);
  const title = `${a.title} by ${a.artist_credit}`;
  const rated = stats.avg ? `Rated ${stats.avg.toFixed(1)} out of 5 by ${stats.count} ${stats.count === 1 ? "member" : "members"}. ` : "";
  const description = `${rated}${a.primary_type || "Album"}${a.first_release_date ? `, ${year(a.first_release_date)}` : ""}. Tracklist, reviews and lists on Liner.`;
  const image = `https://coverartarchive.org/release-group/${id}/front-500`;
  return { title, description, openGraph: { title, description, images: [image] }, twitter: { card: "summary", images: [image] } };
}

export async function artistMeta(id: string): Promise<Metadata> {
  const a = await getArtist(id);
  if (!a) return { title: "Artist" };
  return { title: a.name, description: `Albums and EPs by ${a.name}, rated and reviewed by members on Liner.` };
}

export async function reviewMeta(logId: number): Promise<Metadata> {
  const r = Number.isInteger(logId) ? await getReview(logId, 0) : undefined;
  if (!r || (await getMember(r.username))?.suspended_at) return { title: "Review" };
  const verb = r.review ? "review" : "diary entry";
  const title = `${r.display_name}’s ${verb} of ${r.title}`;
  const stars = r.rating ? `${starText(r.rating)} out of 5. ` : "";
  const description = clip(`${stars}${r.review ?? `${r.title} by ${r.artist_credit}, logged on Liner.`}`);
  return {
    title,
    description,
    openGraph: { title, description, images: [`/review/${logId}/card`] },
  };
}

export async function memberMeta(username: string, page?: "diary" | "lists" | "stats"): Promise<Metadata> {
  const m = await getMember(username);
  if (!m || m.suspended_at) return { title: "Profile" };
  const title = page === "stats" ? `${m.display_name}’s listening stats` : page === "diary" ? `${m.display_name}’s diary` : page === "lists" ? `${m.display_name}’s lists` : `${m.display_name} (@${m.username})`;
  return { title, description: m.bio || `${m.display_name}’s music diary, ratings and reviews on Liner.` };
}

export async function listMeta(id: number): Promise<Metadata> {
  const l = Number.isInteger(id) ? await getList(id) : undefined;
  if (!l || l.hidden_at || l.suspended_at) return { title: "List" };
  return { title: `${l.title}, a list by ${l.display_name}`, description: clip(l.description || `A ${l.ranked ? "ranked " : ""}list of albums on Liner.`) };
}
