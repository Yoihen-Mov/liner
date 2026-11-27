import type { NextRequest } from "next/server";
import { searchLocal } from "@/lib/queries";
import { searchCatalog } from "@/lib/search";

/** Two scopes so the palette can show Liner's own results instantly while MusicBrainz catches up. */
export async function GET(req: NextRequest) {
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
  return Response.json(await searchLocal(q));
}
