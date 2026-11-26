import { connection } from "next/server";
import { get } from "@/lib/db";

/** Render's health check. Opening the database also applies the schema on a fresh disk. */
export async function GET() {
  await connection();
  try {
    const { albums } = await get<{ albums: number }>("SELECT count(*) AS albums FROM albums") ?? { albums: 0 };
    return Response.json({ ok: true, albums, commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("Health check failed", e);
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
