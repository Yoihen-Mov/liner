import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { getMember, getReview } from "@/lib/queries";
import { coverDataUrl, googleFont } from "@/lib/og";
import { STAR } from "@/components/Stars";
import { hashHue, shortDate, year } from "@/lib/format";

/** A 1080×1920 story card for one diary entry: cover, rating, review excerpt and who wrote it. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const logId = Number(id);
  const r = Number.isInteger(logId) ? await getReview(logId, 0) : undefined;
  if (!r || (await getMember(r.username))?.suspended_at) return new Response("Not found", { status: 404 });

  const [cover, serif, sans, sansBold] = await Promise.all([
    coverDataUrl(r.album_id),
    googleFont("Instrument Serif", 400),
    googleFont("Inter", 400),
    googleFont("Inter", 600),
  ]);

  const INK = "#111215";
  const PAPER = "#F3EFE7";
  const SOFT = "#A9ABB3";
  const ACCENT = "#FF5B2E";
  const EMPTY = "#3A3D45";
  const hue = hashHue(r.album_id);
  const title = r.title.length > 48 ? `${r.title.slice(0, 46).trimEnd()}…` : r.title;
  const titleSize = title.length <= 18 ? 104 : title.length <= 30 ? 84 : 66;
  const review = r.review ? (r.review.length > 170 ? `${r.review.slice(0, 168).trimEnd()}…` : r.review) : null;
  const initials = r.display_name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  const star = (i: number) => {
    const fill = r.rating ?? 0;
    const full = fill >= (i + 1) * 2;
    const half = !full && fill === i * 2 + 1;
    return (
      <svg key={i} width="64" height="64" viewBox="0 0 24 24">
        {half ? (
          <defs>
            <linearGradient id={`half${i}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="50%" stopColor={ACCENT} />
              <stop offset="50%" stopColor={EMPTY} />
            </linearGradient>
          </defs>
        ) : null}
        <path d={STAR} fill={half ? `url(#half${i})` : full ? ACCENT : EMPTY} />
      </svg>
    );
  };

  const fonts = [
    serif && { name: "Instrument Serif", data: serif, weight: 400 as const, style: "normal" as const },
    sans && { name: "Inter", data: sans, weight: 400 as const, style: "normal" as const },
    sansBold && { name: "Inter", data: sansBold, weight: 600 as const, style: "normal" as const },
  ].filter((f): f is NonNullable<typeof f> => !!f);

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: INK, color: PAPER, padding: "88px 88px 96px", fontFamily: "Inter" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: 72, lineHeight: 1 }}>
            Liner<span style={{ color: ACCENT }}>.</span>
          </div>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 600, letterSpacing: 5, color: ACCENT }}>
            {r.review ? "REVIEW" : "DIARY"}
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "center", marginTop: 72 }}>
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element -- rendered into a PNG, not the page
            <img src={cover} width={760} height={760} alt="" style={{ borderRadius: 20, objectFit: "cover" }} />
          ) : (
            <div style={{ width: 760, height: 760, borderRadius: 20, display: "flex", alignItems: "flex-end", padding: 56, fontFamily: "Instrument Serif", fontSize: 80, lineHeight: 1, color: "#fff", background: `linear-gradient(140deg, hsl(${hue}, 55%, 42%), hsl(${(hue + 50) % 360}, 60%, 22%))` }}>
              {title}
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", marginTop: 64 }}>
          <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: titleSize, lineHeight: 1 }}>{title}</div>
          <div style={{ display: "flex", fontSize: 38, color: SOFT, marginTop: 18 }}>
            {r.artist_credit}
            {r.first_release_date ? ` · ${year(r.first_release_date)}` : ""}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", marginTop: 40 }}>
          {r.rating ? [0, 1, 2, 3, 4].map(star) : null}
          {r.liked ? (
            <svg width="56" height="56" viewBox="0 0 24 24" style={{ marginLeft: r.rating ? 24 : 0 }}>
              <path fill={ACCENT} d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3.1 1.7-1.9 3.1-3.1 5.3-3.1 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z" />
            </svg>
          ) : null}
          {!r.rating && !r.liked ? <div style={{ display: "flex", fontSize: 34, color: SOFT }}>Listened {shortDate(r.listened_on)}</div> : null}
        </div>

        {review ? (
          <div style={{ display: "flex", marginTop: 40, fontSize: 40, lineHeight: 1.45, color: PAPER }}>“{review}”</div>
        ) : null}

        <div style={{ display: "flex", flexGrow: 1 }} />

        <div style={{ display: "flex", alignItems: "center", borderTop: "2px solid #2E3036", paddingTop: 40 }}>
          <div style={{ width: 80, height: 80, borderRadius: 40, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 32, fontWeight: 600, color: "#fff", background: `linear-gradient(140deg, hsl(${hashHue(r.username)}, 50%, 48%), hsl(${(hashHue(r.username) + 40) % 360}, 55%, 32%))` }}>
            {initials}
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginLeft: 24 }}>
            <div style={{ display: "flex", fontSize: 36, fontWeight: 600 }}>{r.display_name}</div>
            <div style={{ display: "flex", fontSize: 30, color: SOFT, marginTop: 4 }}>@{r.username} on Liner</div>
          </div>
        </div>
      </div>
    ),
    {
      width: 1080,
      height: 1920,
      fonts: fonts.length ? fonts : undefined,
      headers: { "Cache-Control": "public, max-age=300" },
    },
  );
}
