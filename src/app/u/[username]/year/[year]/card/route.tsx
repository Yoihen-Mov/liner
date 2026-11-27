import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { getMember } from "@/lib/queries";
import { topArtists, topGenres, topRated, totals } from "@/lib/stats";
import { C, CatStrip, Logo, Signed, Sleeve, Stripes, cardFonts, catalogue, clip, coverDataUrl } from "@/lib/og";

/** A 1080×1920 story card for a member's Year in Liner. */
export async function GET(_req: Request, { params }: { params: Promise<{ username: string; year: string }> }) {
  await connection();
  const { username, year: y } = await params;
  const member = await getMember(username);
  const year = Number(y);
  if (!member || member.suspended_at || !/^\d{4}$/.test(y)) return new Response("Not found", { status: 404 });
  const s = { userId: member.id, year };
  const t = await totals(s);
  if (!t.logs) return new Response("Not found", { status: 404 });

  const [released, top, artists, genres] = await Promise.all([topRated(s, 1, true), topRated(s, 4), topArtists(s, 1), topGenres(s, 1)]);
  const releasedFav = released[0];
  const aoty = releasedFav ?? top[0];
  const rest = top.filter((a) => a.id !== aoty?.id).slice(0, 3);
  const artist = artists[0];
  const genre = genres.rows[0];

  const [cover, fonts] = await Promise.all([aoty ? coverDataUrl(aoty.id) : Promise.resolve(null), cardFonts()]);

  // Side A and side B, like the landing page's track list
  const tracks = [
    artist && { side: "A1", label: "Top artist", value: artist.name },
    genre && { side: "A2", label: "Top genre", value: genre.genre },
    ...rest.map((a, i) => ({ side: `B${i + 1}`, label: i === 0 ? "Also loved" : "", value: a.title })),
  ].filter((x): x is { side: string; label: string; value: string } => !!x);

  const stat = (value: number, label: string, first = false) => (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, paddingTop: 26, paddingLeft: first ? 0 : 28, borderLeft: first ? "none" : `2px solid ${C.line}` }}>
      <div style={{ display: "flex", fontFamily: "Archivo Condensed", fontWeight: 900, fontSize: 112, lineHeight: 0.9 }}>{value.toLocaleString("en-GB")}</div>
      <div style={{ display: "flex", fontWeight: 700, fontSize: 24, letterSpacing: 2.5, textTransform: "uppercase", color: C.soft, marginTop: 12 }}>{label}</div>
    </div>
  );

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", position: "relative", background: C.paper, color: C.ink, padding: "64px 80px 88px", fontFamily: "Archivo" }}>
        <Stripes width={560} right={80} />
        <Logo />
        <CatStrip items={[catalogue(y), "Year in Liner", `@${clip(member.username, 20)}`]} />

        <div style={{ display: "flex", marginTop: 44, fontFamily: "Archivo Condensed", fontWeight: 900, fontSize: 340, lineHeight: 0.8, letterSpacing: -5, color: C.accent }}>{y}</div>
        <div style={{ display: "flex", marginTop: 24, fontFamily: "Archivo Condensed", fontWeight: 800, fontSize: 64, lineHeight: 0.95, textTransform: "uppercase" }}>
          {`${clip(member.display_name, 24)}’s year in music`}
        </div>

        {aoty ? (
          <div style={{ display: "flex", alignItems: "center", marginTop: 56 }}>
            <Sleeve cover={cover} size={300} peek={84} seed={aoty.id} />
            <div style={{ display: "flex", flexDirection: "column", marginLeft: 40, flex: 1 }}>
              <div style={{ display: "flex", fontWeight: 700, fontSize: 24, letterSpacing: 2.5, textTransform: "uppercase", color: C.accentText }}>{releasedFav ? `Album of ${y}` : "Favourite listen"}</div>
              <div style={{ display: "flex", marginTop: 14, fontFamily: "Archivo Condensed", fontWeight: 800, fontSize: aoty.title.length > 22 ? 60 : 78, lineHeight: 0.9, textTransform: "uppercase" }}>{clip(aoty.title, 44)}</div>
              <div style={{ display: "flex", marginTop: 16, fontWeight: 700, fontSize: 26, letterSpacing: 1.5, textTransform: "uppercase", color: C.soft }}>{clip(aoty.artist_credit, 30)}</div>
            </div>
          </div>
        ) : null}

        <div style={{ display: "flex", marginTop: 56, borderTop: `4px solid ${C.ink}` }}>
          {stat(t.albums, "Albums", true)}
          {stat(t.artists, "Artists")}
          {stat(t.firstNew, "New to me")}
        </div>

        {tracks.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 40 }}>
            {tracks.map((row) => (
              <div key={row.side} style={{ display: "flex", alignItems: "baseline", padding: "16px 0", borderTop: `2px solid ${C.line}` }}>
                <div style={{ display: "flex", width: 72, fontFamily: "DM Mono", fontWeight: 500, fontSize: 24, color: C.accentText }}>{row.side}</div>
                <div style={{ display: "flex", width: 220, fontWeight: 700, fontSize: 22, letterSpacing: 2.5, textTransform: "uppercase", color: C.soft }}>{row.label}</div>
                <div style={{ display: "flex", flex: 1, fontWeight: 700, fontSize: 34 }}>{clip(row.value, 34)}</div>
              </div>
            ))}
          </div>
        ) : null}

        <div style={{ display: "flex", flexGrow: 1 }} />
        <Signed username={member.username} displayName={member.display_name} />
      </div>
    ),
    { width: 1080, height: 1920, fonts, headers: { "Cache-Control": "public, max-age=300" } },
  );
}
