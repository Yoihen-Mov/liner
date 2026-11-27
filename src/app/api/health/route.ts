import { after, connection } from "next/server";
import { get } from "@/lib/db";
import { ensurePreload } from "@/lib/preload";

/**
 * Render's health check. Opening the database also applies the schema on a fresh disk, and the
 * first check after a deploy or a wake starts the catalog pre-load.
 * Render calls this often and Turso bills by rows read, so the sizes are the highest row ids
 * (one row each) rather than a count of every row. They're approximate.
 */
export async function GET() {
  await connection();
  after(ensurePreload);
  try {
    const size = await get<{ albums: number | null; artists: number | null }>(
      "SELECT (SELECT max(rowid) FROM albums) AS albums, (SELECT max(rowid) FROM artists) AS artists",
    );
    return Response.json(
      { ok: true, albums: size?.albums ?? 0, artists: size?.artists ?? 0, commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error("Health check failed", e);
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
