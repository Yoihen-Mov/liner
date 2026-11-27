import { after, type NextRequest } from "next/server";
import { searchMembers } from "@/lib/queries";
import { searchCatalog, searchLiner } from "@/lib/search";
import { ensurePreload } from "@/lib/preload";

/**
 * Two scopes: Liner's own catalog and members answer instantly from the search index, while the
 * remote scope asks MusicBrainz for anything Liner doesn't have yet.
 */
export async function GET(req: NextRequest) {
  after(ensurePreload); // keeps the pre-loaded catalog filling in and fresh; cheap when there's nothing to do
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return Response.json({});
  if (req.nextUrl.searchParams.get("scope") === "remote") {
    try {
      // req.signal ends when the person types on, so their abandoned searches leave MusicBrainz's queue
      return Response.json(await searchCatalog(q, req.signal));
    } catch {
      return Response.json({ artists: [], artistAlbums: null, albums: [], lead: "albums", error: "unavailable" });
    }
  }
  const [catalog, members] = await Promise.all([
    searchLiner(q).catch(() => ({ artists: [], artistAlbums: null, albums: [], lead: "albums" as const })),
    searchMembers(q).catch(() => []),
  ]);
  return Response.json({ ...catalog, members });
}
