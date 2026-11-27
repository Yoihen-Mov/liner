import "server-only";
import { hashHue } from "./format";
import { SITE_URL } from "./site";

/**
 * Helpers for the generated share cards, which wear the site's record-shop look: paper and ink,
 * the orange stripes, condensed capitals, catalogue small print and a record out of its sleeve.
 */

/* ---------- Fonts ---------- */

/**
 * The image renderer needs TrueType fonts, which Google Fonts serves to server-side requests.
 * Asking for one width and weight returns a static instance of a variable family. Each face is
 * fetched once per server process.
 */
const fonts = new Map<string, Promise<ArrayBuffer | null>>();

export function googleFont(family: string, weight: number, width?: number): Promise<ArrayBuffer | null> {
  const axes = width ? `wdth,wght@${width},${weight}` : `wght@${weight}`;
  const key = `${family}:${axes}`;
  let job = fonts.get(key);
  if (!job) {
    job = (async () => {
      try {
        const css = await (
          await fetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:${axes}`, { signal: AbortSignal.timeout(5000) })
        ).text();
        const url = css.match(/src: url\((.+?)\) format\('(?:truetype|opentype)'\)/)?.[1];
        if (!url) return null;
        return withoutKerning(await (await fetch(url, { signal: AbortSignal.timeout(5000) })).arrayBuffer());
      } catch {
        fonts.delete(key); // try again on the next request
        return null;
      }
    })();
    fonts.set(key, job);
  }
  return job;
}

/**
 * The renderer draws kerned glyphs but spaces words by their unkerned width, which leaves a wide
 * gap after heavily kerned words ("MAYA  OKAFOR"). Renaming the kerning tables in the font's table
 * directory hides them, so measuring and drawing agree.
 */
function withoutKerning(buf: ArrayBuffer): ArrayBuffer {
  const view = new DataView(buf);
  const tables = view.getUint16(4);
  for (let i = 0; i < tables; i++) {
    const at = 12 + 16 * i;
    const tag = view.getUint32(at);
    if (tag === 0x47504f53 /* GPOS */ || tag === 0x6b65726e /* kern */) view.setUint8(at, 0x78 /* x */);
  }
  return buf;
}

type Weight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

// The renderer can't pick a face by width, so the condensed cut gets a name of its own
const FACES: { name: string; family: string; weight: Weight; width?: number }[] = [
  { name: "Archivo Condensed", family: "Archivo", weight: 800, width: 62.5 },
  { name: "Archivo Condensed", family: "Archivo", weight: 900, width: 62.5 },
  { name: "Archivo", family: "Archivo", weight: 400 },
  { name: "Archivo", family: "Archivo", weight: 700 },
  { name: "DM Mono", family: "DM Mono", weight: 500 },
  { name: "Sacramento", family: "Sacramento", weight: 400 },
];

/** The site's faces, for ImageResponse. Faces that fail to load are left out and the card falls back. */
export async function cardFonts() {
  const data = await Promise.all(FACES.map((f) => googleFont(f.family, f.weight, f.width)));
  const loaded = FACES.flatMap((f, i) => {
    const d = data[i];
    return d ? [{ name: f.name, data: d, weight: f.weight, style: "normal" as const }] : [];
  });
  return loaded.length ? loaded : undefined;
}

/* ---------- Covers ---------- */

const covers = new Map<string, string | null>();
const COVER_CACHE_SIZE = 200;

/** The album cover as a data URL, so a missing cover can fall back instead of failing the render. Cached per process. */
export async function coverDataUrl(albumId: string): Promise<string | null> {
  if (covers.has(albumId)) return covers.get(albumId)!;
  let url: string | null = null;
  try {
    // The archive redirects through archive.org, which is the slow part of a card render
    const res = await fetch(`https://coverartarchive.org/release-group/${albumId}/front-500`, { signal: AbortSignal.timeout(6000) });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && /^image\/(jpeg|png)/.test(type)) url = `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
    else if (res.status !== 404) return null; // a temporary failure: don't remember it
  } catch {
    return null;
  }
  if (covers.size >= COVER_CACHE_SIZE) covers.delete(covers.keys().next().value!);
  covers.set(albumId, url);
  return url;
}

/* ---------- Card parts ---------- */

/** The light theme's colours. A card is shared outside the site, so it doesn't follow dark mode. */
export const C = {
  paper: "#F4F0E6",
  ink: "#121212",
  soft: "#56514A",
  faint: "#898275",
  line: "#BDB29E",
  accent: "#FF5F0F",
  accentText: "#B13F08",
  starEmpty: "#D3CAB8",
};

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A catalogue number in the shop's style: LNR-0042. */
export const catalogue = (n: number | string) => `LNR-${String(n).padStart(4, "0")}`;

const HOST = new URL(SITE_URL).host.replace(/^www\./, "");

/** The orange stripes from the brand card, hanging from the card's top edge (the same shapes as the landing page). */
export function Stripes({ width, right = 0 }: { width: number; right?: number }) {
  return (
    <div style={{ display: "flex", position: "absolute", top: 0, right }}>
      <svg width={width} height={Math.round((width * 52) / 520)} viewBox="0 0 520 52">
        <defs>
          <linearGradient id="stripe" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#FF5A0A" />
            <stop offset="1" stopColor="#FFB21C" />
          </linearGradient>
        </defs>
        <polygon points="11.6,0 451.7,0 490,28 11.6,28" fill="url(#stripe)" />
        <polygon points="126,36 471.8,36 490,46 126,46" fill="url(#stripe)" />
        <polygon points="498,0 507.9,0 520,18 510.1,18" fill="url(#stripe)" />
      </svg>
    </div>
  );
}

/** The signed wordmark. */
export function Logo({ size = 120 }: { size?: number }) {
  return <div style={{ display: "flex", fontFamily: "Sacramento", fontSize: size, lineHeight: 1, color: C.ink }}>Liner</div>;
}

/** The catalogue line under the logo: number first in mono, then spaced capitals between hard rules. */
export function CatStrip({ items }: { items: string[] }) {
  return (
    <div
      style={{
        display: "flex",
        gap: 40,
        marginTop: 36,
        padding: "22px 0",
        borderTop: `4px solid ${C.ink}`,
        borderBottom: `2px solid ${C.line}`,
        fontFamily: "Archivo",
        fontWeight: 700,
        fontSize: 26,
        letterSpacing: 2.5,
        textTransform: "uppercase",
        color: C.soft,
      }}
    >
      {items.map((t, i) => (
        <div key={i} style={i === 0 ? { display: "flex", fontFamily: "DM Mono", fontWeight: 500, letterSpacing: 0.5, color: C.accentText } : { display: "flex" }}>
          {t}
        </div>
      ))}
    </div>
  );
}

const GROOVES = Array.from({ length: 36 }, (_, i) => 30 + i * 1.9);

/** A black record with an orange label, drawn like the site's sleeve hover. */
function Disc({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 200 200">
      <circle cx="100" cy="100" r="100" fill={C.ink} />
      {GROOVES.map((r) => (
        <circle key={r} cx="100" cy="100" r={r} fill="none" stroke="#2A2A2A" strokeWidth="0.7" />
      ))}
      <circle cx="100" cy="100" r="26.3" fill="#0B0B0B" />
      <circle cx="100" cy="100" r="24" fill={C.accent} />
      <circle cx="100" cy="100" r="3.4" fill={C.paper} />
    </svg>
  );
}

/** The cover with its record pulled `peek` pixels out of the sleeve, like the album page. */
export function Sleeve({ cover, size, peek, seed, title }: { cover: string | null; size: number; peek: number; seed: string; title?: string }) {
  const inset = Math.round(size * 0.03);
  const hue = hashHue(seed);
  return (
    <div style={{ display: "flex", position: "relative", width: size + peek, height: size }}>
      <div style={{ display: "flex", position: "absolute", top: inset, left: inset + peek, borderRadius: size, boxShadow: "0 10px 26px rgba(0, 0, 0, 0.3)" }}>
        <Disc size={size - inset * 2} />
      </div>
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element -- rendered into a PNG, not the page
        <img src={cover} width={size} height={size} alt="" style={{ position: "absolute", top: 0, left: 0, objectFit: "cover", boxShadow: "0 18px 50px rgba(30, 20, 5, 0.24)" }} />
      ) : (
        <div
          style={{
            display: "flex",
            position: "absolute",
            top: 0,
            left: 0,
            width: size,
            height: size,
            alignItems: "flex-end",
            padding: Math.round(size * 0.07),
            fontFamily: "Archivo Condensed",
            fontWeight: 800,
            fontSize: Math.round(size * 0.11),
            lineHeight: 0.9,
            textTransform: "uppercase",
            color: "#fff",
            background: `linear-gradient(140deg, hsl(${hue}, 55%, 42%), hsl(${(hue + 50) % 360}, 60%, 22%))`,
            boxShadow: "0 18px 50px rgba(30, 20, 5, 0.24)",
          }}
        >
          {title ?? ""}
        </div>
      )}
    </div>
  );
}

/** Who it's from, under a hard rule, with the site's address on the right. */
export function Signed({ username, displayName }: { username: string; displayName: string }) {
  const hue = hashHue(username);
  const initials = displayName.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div style={{ display: "flex", alignItems: "center", borderTop: `4px solid ${C.ink}`, paddingTop: 36 }}>
      <div
        style={{
          display: "flex",
          width: 88,
          height: 88,
          borderRadius: 44,
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "Archivo",
          fontWeight: 700,
          fontSize: 34,
          color: "#fff",
          background: `linear-gradient(140deg, hsl(${hue}, 50%, 48%), hsl(${(hue + 40) % 360}, 55%, 32%))`,
        }}
      >
        {initials}
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginLeft: 24 }}>
        <div style={{ display: "flex", fontFamily: "Archivo", fontWeight: 700, fontSize: 38, color: C.ink }}>{clip(displayName, 26)}</div>
        <div style={{ display: "flex", fontFamily: "Archivo", fontSize: 30, color: C.soft, marginTop: 2 }}>@{username} on Liner</div>
      </div>
      <div style={{ display: "flex", flexGrow: 1 }} />
      <div style={{ display: "flex", fontFamily: "DM Mono", fontWeight: 500, fontSize: 26, color: C.faint }}>{HOST}</div>
    </div>
  );
}
