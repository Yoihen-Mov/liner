import type { NextRequest } from "next/server";
import { searchLocal } from "@/lib/queries";
import { searchCatalog } from "@/lib/musicbrainz";

/** Two scopes so the palette can show Liner's own results instantly while MusicBrainz catches up. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return Response.json({});
  if (req.nextUrl.searchParams.get("scope") === "remote") {
    try {
      return Response.json({ catalog: await searchCatalog(q) });
    } catch {
      return Response.json({ catalog: [], error: "unavailable" });
    }
  }
  return Response.json(await searchLocal(q));
}
