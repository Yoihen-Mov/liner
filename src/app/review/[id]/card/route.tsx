import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { getMember, getReview } from "@/lib/queries";
import { C, CatStrip, Logo, Signed, Sleeve, Stripes, cardFonts, catalogue, clip, coverDataUrl } from "@/lib/og";
import { STAR } from "@/components/Stars";
import { shortDate, year } from "@/lib/format";

/** A 1080×1920 story card for one diary entry: cover, rating, review excerpt and who wrote it. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const logId = Number(id);
  const r = Number.isInteger(logId) ? await getReview(logId, 0) : undefined;
  if (!r || (await getMember(r.username))?.suspended_at) return new Response("Not found", { status: 404 });

  const [cover, fonts] = await Promise.all([coverDataUrl(r.album_id), cardFonts()]);

  const title = clip(r.title, 48);
  const titleSize = title.length <= 14 ? 150 : title.length <= 24 ? 124 : title.length <= 36 ? 100 : 84;
  const review = r.review ? clip(r.review, 160) : null;
  const released = year(r.first_release_date);

  const star = (i: number) => {
    const fill = r.rating ?? 0;
    const full = fill >= (i + 1) * 2;
    const half = !full && fill === i * 2 + 1;
    return (
      <svg key={i} width="64" height="64" viewBox="0 0 24 24" style={{ marginRight: 6 }}>
        {half ? (
          <defs>
            <linearGradient id={`half${i}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="50%" stopColor={C.accent} />
              <stop offset="50%" stopColor={C.starEmpty} />
            </linearGradient>
          </defs>
        ) : null}
        <path d={STAR} fill={half ? `url(#half${i})` : full ? C.accent : C.starEmpty} />
      </svg>
    );
  };

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", position: "relative", background: C.paper, color: C.ink, padding: "64px 80px 88px", fontFamily: "Archivo" }}>
        <Stripes width={560} right={80} />
        <Logo />
        <CatStrip items={[catalogue(logId), r.review ? "Review" : "Diary entry", `Played ${shortDate(r.listened_on)}`]} />

        <div style={{ display: "flex", marginTop: 60 }}>
          <Sleeve cover={cover} size={review ? 600 : 700} peek={review ? 170 : 190} seed={r.album_id} title={title} />
        </div>

        <div style={{ display: "flex", marginTop: 56, fontFamily: "Archivo Condensed", fontWeight: 800, fontSize: titleSize, lineHeight: 0.9, textTransform: "uppercase" }}>{title}</div>
        <div style={{ display: "flex", alignItems: "baseline", marginTop: 20 }}>
          <div style={{ display: "flex", fontWeight: 700, fontSize: 34, letterSpacing: 1.5, textTransform: "uppercase", color: C.soft }}>{clip(r.artist_credit, 40)}</div>
          {released ? <div style={{ display: "flex", fontFamily: "DM Mono", fontWeight: 500, fontSize: 30, color: C.faint, marginLeft: 18 }}>{released}</div> : null}
        </div>

        {r.rating || r.liked ? (
          <div style={{ display: "flex", alignItems: "center", marginTop: 36 }}>
            {r.rating ? [0, 1, 2, 3, 4].map(star) : null}
            {r.liked ? (
              <svg width="56" height="56" viewBox="0 0 24 24" style={{ marginLeft: r.rating ? 18 : 0 }}>
                <path fill={C.accent} d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3.1 1.7-1.9 3.1-3.1 5.3-3.1 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z" />
              </svg>
            ) : null}
          </div>
        ) : null}

        {review ? <div style={{ display: "flex", marginTop: 36, fontSize: 40, lineHeight: 1.4 }}>“{review}”</div> : null}

        <div style={{ display: "flex", flexGrow: 1 }} />
        <Signed username={r.username} displayName={r.display_name} />
      </div>
    ),
    {
      width: 1080,
      height: 1920,
      fonts,
      headers: { "Cache-Control": "public, max-age=300" },
    },
  );
}
