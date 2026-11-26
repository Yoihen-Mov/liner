import "server-only";

/**
 * Helpers for generated images. The image renderer needs TrueType fonts, which Google Fonts
 * serves to server-side requests; each face is fetched once per server process.
 */
const fonts = new Map<string, Promise<ArrayBuffer | null>>();

export function googleFont(family: string, weight: number): Promise<ArrayBuffer | null> {
  const key = `${family}:${weight}`;
  let job = fonts.get(key);
  if (!job) {
    job = (async () => {
      try {
        const css = await (
          await fetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weight}`, { signal: AbortSignal.timeout(5000) })
        ).text();
        const url = css.match(/src: url\((.+?)\) format\('(?:truetype|opentype)'\)/)?.[1];
        if (!url) return null;
        return await (await fetch(url, { signal: AbortSignal.timeout(5000) })).arrayBuffer();
      } catch {
        fonts.delete(key); // try again on the next request
        return null;
      }
    })();
    fonts.set(key, job);
  }
  return job;
}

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
