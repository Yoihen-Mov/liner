import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { getMember } from "@/lib/queries";
import { topArtists, topGenres, topRated, totals } from "@/lib/stats";
import { coverDataUrl, googleFont } from "@/lib/og";
import { hashHue } from "@/lib/format";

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

  const [cover, serif, sans, sansBold] = await Promise.all([
    aoty ? coverDataUrl(aoty.id) : Promise.resolve(null),
    googleFont("Instrument Serif", 400),
    googleFont("Inter", 400),
    googleFont("Inter", 600),
  ]);
  const fonts = [
    serif && { name: "Instrument Serif", data: serif, weight: 400 as const, style: "normal" as const },
    sans && { name: "Inter", data: sans, weight: 400 as const, style: "normal" as const },
    sansBold && { name: "Inter", data: sansBold, weight: 600 as const, style: "normal" as const },
  ].filter((f): f is NonNullable<typeof f> => !!f);

  const INK = "#111215";
  const PAPER = "#F3EFE7";
  const SOFT = "#A9ABB3";
  const ACCENT = "#FF5B2E";
  const LINE = "#2E3036";
  const hue = hashHue(aoty?.id ?? username);
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  const initials = member.display_name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  const stat = (value: string, label: string) => (
    <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
      <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: 96, lineHeight: 1 }}>{value}</div>
      <div style={{ display: "flex", fontSize: 28, color: SOFT, marginTop: 8 }}>{label}</div>
    </div>
  );

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: INK, color: PAPER, padding: "88px 88px 96px", fontFamily: "Inter" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: 64, lineHeight: 1 }}>
            Liner<span style={{ color: ACCENT }}>.</span>
          </div>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 600, letterSpacing: 5, color: ACCENT }}>YEAR IN LINER</div>
        </div>

        <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: 260, lineHeight: 0.9, color: ACCENT, marginTop: 56 }}>{y}</div>
        <div style={{ display: "flex", fontSize: 38, color: SOFT, marginTop: 12 }}>{clip(member.display_name, 28)}’s year in music</div>

        {aoty ? (
          <div style={{ display: "flex", alignItems: "center", marginTop: 64 }}>
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element -- rendered into a PNG, not the page
              <img src={cover} width={360} height={360} alt="" style={{ borderRadius: 18, objectFit: "cover" }} />
            ) : (
              <div style={{ width: 360, height: 360, borderRadius: 18, display: "flex", background: `linear-gradient(140deg, hsl(${hue}, 55%, 42%), hsl(${(hue + 50) % 360}, 60%, 22%))` }} />
            )}
            <div style={{ display: "flex", flexDirection: "column", marginLeft: 44, flex: 1 }}>
              <div style={{ display: "flex", fontSize: 24, fontWeight: 600, letterSpacing: 4, color: ACCENT }}>{releasedFav ? `ALBUM OF ${y}` : "FAVOURITE LISTEN"}</div>
              <div style={{ display: "flex", fontFamily: "Instrument Serif", fontSize: aoty.title.length > 22 ? 58 : 76, lineHeight: 1, marginTop: 14 }}>{clip(aoty.title, 44)}</div>
              <div style={{ display: "flex", fontSize: 32, color: SOFT, marginTop: 14 }}>{clip(aoty.artist_credit, 34)}</div>
            </div>
          </div>
        ) : null}

        <div style={{ display: "flex", marginTop: 72, paddingTop: 48, borderTop: `2px solid ${LINE}` }}>
          {stat(t.albums.toLocaleString(), "albums")}
          {stat(t.artists.toLocaleString(), "artists")}
          {stat(t.firstNew.toLocaleString(), "new to me")}
        </div>

        <div style={{ display: "flex", flexDirection: "column", marginTop: 56 }}>
          {artist ? (
            <div style={{ display: "flex", fontSize: 34, marginBottom: 18 }}>
              <span style={{ color: SOFT, width: 230 }}>Top artist</span>
              <span style={{ fontWeight: 600 }}>{clip(artist.name, 30)}</span>
            </div>
          ) : null}
          {genre ? (
            <div style={{ display: "flex", fontSize: 34, marginBottom: 18 }}>
              <span style={{ color: SOFT, width: 230 }}>Top genre</span>
              <span style={{ fontWeight: 600 }}>{clip(genre.genre, 30)}</span>
            </div>
          ) : null}
          {rest.length ? (
            <div style={{ display: "flex", fontSize: 34 }}>
              <span style={{ color: SOFT, width: 230 }}>Also loved</span>
              <span style={{ display: "flex", flexDirection: "column", flex: 1 }}>
                {rest.map((a) => (
                  <span key={a.id} style={{ display: "flex", marginBottom: 8 }}>{clip(a.title, 32)}</span>
                ))}
              </span>
            </div>
          ) : null}
        </div>

        <div style={{ display: "flex", flexGrow: 1 }} />

        <div style={{ display: "flex", alignItems: "center", borderTop: `2px solid ${LINE}`, paddingTop: 40 }}>
          <div style={{ width: 80, height: 80, borderRadius: 40, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 32, fontWeight: 600, color: "#fff", background: `linear-gradient(140deg, hsl(${hashHue(username)}, 50%, 48%), hsl(${(hashHue(username) + 40) % 360}, 55%, 32%))` }}>
            {initials}
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginLeft: 24 }}>
            <div style={{ display: "flex", fontSize: 36, fontWeight: 600 }}>{clip(member.display_name, 30)}</div>
            <div style={{ display: "flex", fontSize: 30, color: SOFT, marginTop: 4 }}>@{username} on Liner</div>
          </div>
        </div>
      </div>
    ),
    { width: 1080, height: 1920, fonts: fonts.length ? fonts : undefined, headers: { "Cache-Control": "public, max-age=300" } },
  );
}
