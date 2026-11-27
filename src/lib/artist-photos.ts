import "server-only";
import { all, get, run, tx } from "./db";
import { USER_AGENT } from "./site";

/**
 * Artist photos from Wikimedia Commons, found through Wikidata, which links artists to their
 * MusicBrainz ids. Commons only hosts freely licensed media. Most artist photos there are CC BY
 * or CC BY-SA: free to use, commercially too, as long as the photographer and the licence are
 * credited. So the credit and licence are saved with every photo and shown wherever it appears
 * large; anything that isn't public domain, CC0, CC BY or CC BY-SA is skipped.
 */

const FREE_LICENSE = /^(cc0|public domain|pd\b|cc by(-sa)? \d)/i;
const TIMEOUT = 8000;
// Commons serves a few standard thumbnail widths; 500 for artist pages, 120 for search
const PAGE_WIDTH = 500;
export const smallPhoto = (url: string) => url.replace(/\/500px-/, "/120px-");

type Photo = { url: string; page: string; credit: string; license: string; licenseUrl: string };

const headers = { "User-Agent": USER_AGENT, Accept: "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Commons gives the author as HTML ("<a href=…>Name</a>"): plain text, entities decoded. */
function plain(html: string | undefined): string {
  return (html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

/** The Commons file name of each artist's Wikidata image, by MusicBrainz id. Null if Wikidata didn't answer. */
async function wikidataImages(ids: string[]): Promise<Map<string, string> | null> {
  const query = `SELECT ?mbid ?image WHERE { VALUES ?mbid { ${ids.map((id) => `"${id}"`).join(" ")} } ?item wdt:P434 ?mbid ; wdt:P18 ?image . }`;
  try {
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      res = await fetch("https://query.wikidata.org/sparql", {
        method: "POST",
        headers: { ...headers, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ query }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
      // Wikidata limits bursts and says how long to wait
      if (res.status !== 429 || attempt >= 3) break;
      await sleep(Math.min(120, Number(res.headers.get("retry-after")) || 30) * 1000);
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { results: { bindings: { mbid: { value: string }; image: { value: string } }[] } };
    const files = new Map<string, string>();
    for (const b of data.results.bindings) {
      // The image is a Special:FilePath URL; the last part is the file name. First one wins.
      const file = decodeURIComponent(b.image.value.split("/").pop() ?? "");
      if (file && !files.has(b.mbid.value)) files.set(b.mbid.value, file);
    }
    return files;
  } catch {
    return null;
  }
}

/** Thumbnail, page, credit and licence for each file, keeping only free licences. Null if Commons didn't answer. */
async function commonsPhotos(files: string[]): Promise<Map<string, Photo> | null> {
  const photos = new Map<string, Photo>();
  for (let i = 0; i < files.length; i += 50) {
    const chunk = files.slice(i, i + 50);
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: String(PAGE_WIDTH),
      iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Credit",
      titles: chunk.map((f) => `File:${f}`).join("|"),
    });
    try {
      const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { headers, signal: AbortSignal.timeout(TIMEOUT) });
      if (!res.ok) return null;
      type Page = {
        title: string;
        imageinfo?: { thumburl?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: string }> }[];
      };
      const data = (await res.json()) as { query?: { pages?: Page[]; normalized?: { from: string; to: string }[] } };
      // Commons tidies names ("a_b.jpg" → "A b.jpg"); map them back to what Wikidata said
      const asked = new Map((data.query?.normalized ?? []).map((n) => [n.to, n.from]));
      for (const p of data.query?.pages ?? []) {
        const info = p.imageinfo?.[0];
        const meta = info?.extmetadata ?? {};
        const license = plain(meta.LicenseShortName?.value);
        if (!info?.thumburl || !info.descriptionurl || !FREE_LICENSE.test(license)) continue;
        const file = (asked.get(p.title) ?? p.title).replace(/^File:/, "");
        photos.set(file, {
          url: info.thumburl.replace(/\?.*$/, ""),
          page: info.descriptionurl,
          credit: plain(meta.Artist?.value) || plain(meta.Credit?.value) || "Wikimedia Commons contributor",
          license,
          licenseUrl: meta.LicenseUrl?.value || info.descriptionurl,
        });
      }
    } catch {
      return null;
    }
  }
  return photos;
}

/**
 * Looks up photos for up to 100 artists and saves what it finds (or that there's none).
 * False when Wikidata or Commons couldn't answer, so the artists are tried again later.
 */
export async function fetchArtistPhotos(ids: string[]): Promise<boolean> {
  const wanted = [...new Set(ids)].slice(0, 100);
  if (!wanted.length) return true;
  const files = await wikidataImages(wanted);
  if (!files) return false;
  const photos = files.size ? await commonsPhotos([...new Set(files.values())]) : new Map<string, Photo>();
  if (!photos) return false;
  const now = new Date().toISOString();
  await tx(async () => {
    for (const id of wanted) {
      const file = files.get(id);
      const p = file ? photos.get(file) : undefined;
      await run(
        `UPDATE artists SET photo_url = ?, photo_page = ?, photo_credit = ?, photo_license = ?, photo_license_url = ?, photo_checked_at = ?
          WHERE id = ?`,
        p?.url ?? null, p?.page ?? null, p?.credit ?? null, p?.license ?? null, p?.licenseUrl ?? null, now, id,
      );
    }
  });
  return true;
}

/** Looks up one artist's photo if it never has been, waiting at most a few seconds. */
export async function ensureArtistPhoto(id: string) {
  const row = await get<{ photo_checked_at: string | null }>("SELECT photo_checked_at FROM artists WHERE id = ?", id);
  if (!row || row.photo_checked_at) return;
  await Promise.race([fetchArtistPhotos([id]), sleep(4000)]);
}

/**
 * Background: photos for the most played artists, 100 per request. Artists without one are
 * looked at again after two months, in case Wikidata has gained a photo.
 */
export async function fillArtistPhotos() {
  const stale = new Date(Date.now() - 60 * 864e5).toISOString();
  for (;;) {
    const batch = await all<{ id: string }>(
      `SELECT id FROM artists WHERE listens > 0 AND (photo_checked_at IS NULL OR (photo_url IS NULL AND photo_checked_at < ?))
        ORDER BY listens DESC LIMIT 100`,
      stale,
    );
    if (!batch.length || !(await fetchArtistPhotos(batch.map((b) => b.id)))) return;
    await sleep(5000); // a gentle pace: Wikidata refuses quick bursts
  }
}
