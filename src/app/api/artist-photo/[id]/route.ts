import { after, connection, type NextRequest } from "next/server";
import { get } from "@/lib/db";
import { ensureArtistPhoto, smallPhoto } from "@/lib/artist-photos";

/**
 * An artist's photo for lists such as search results: a redirect to the Wikimedia Commons
 * thumbnail (?size=small for 120 px), or 404 when there's none, so the list shows an initial.
 * The full credit is on the artist page each list item links to. An artist never looked up yet
 * is looked up after the response, so their photo is there next time.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const row = await get<{ photo_url: string | null; photo_checked_at: string | null }>(
    "SELECT photo_url, photo_checked_at FROM artists WHERE id = ?",
    id,
  ).catch(() => undefined);
  if (row && !row.photo_checked_at) after(() => ensureArtistPhoto(id).catch(() => undefined));
  if (!row?.photo_url) return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=3600" } });
  const url = req.nextUrl.searchParams.get("size") === "small" ? smallPhoto(row.photo_url) : row.photo_url;
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "public, max-age=86400" } });
}
