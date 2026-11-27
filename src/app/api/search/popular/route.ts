import { connection } from "next/server";
import { getBrowserIndex } from "@/lib/search";

/**
 * The popular-music index the search box downloads once and searches as you type
 * (src/lib/browser-search.ts). Built at most every six hours on the server; browsers keep it for
 * an hour and may use a stale copy for a day while fetching a fresh one.
 */
export async function GET() {
  await connection();
  try {
    return Response.json(await getBrowserIndex(), {
      headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" },
    });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
