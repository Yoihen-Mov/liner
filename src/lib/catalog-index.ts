import "server-only";
import { all, get, run } from "./db";
import { words } from "./match";

/**
 * The search index (search_terms): one row per word of each artist name and of each album's
 * title and artist. A search reads only the index rows that start with what was typed, a few
 * hundred at most, instead of every album: Turso's free plan counts rows read.
 */

export type IndexEntry = { kind: "artist" | "album"; id: string; text: string };

/** The index rows starting with a word are the ones from `from` up to (not including) `to`. */
export const prefixRange = (word: string): [from: string, to: string] => [word, `${word}\u{10FFFF}`];

/**
 * Adds the words of these names. A renamed record keeps its old words too, which only adds a
 * candidate that the ranking then drops for not matching.
 */
export async function indexCatalog(entries: IndexEntry[]) {
  const rows = entries.flatMap((e) => words(e.text).map((w) => [w, e.kind, e.id]));
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await run(`INSERT OR IGNORE INTO search_terms (term, kind, id) VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}`, ...chunk.flat());
  }
}

// Bump to rebuild the index everywhere on the next start, e.g. after changing how words are split
const INDEX_VERSION = "1";
let building: Promise<void> | null = null;

/** Indexes everything already in the catalog, once per index version. Safe to call often. */
export function ensureSearchIndex(): Promise<void> {
  building ??= (async () => {
    const done = await get<{ value: string }>("SELECT value FROM meta WHERE key = 'search_index'");
    if (done?.value === INDEX_VERSION) return;
    // Page by id rather than OFFSET, which would re-read every skipped row
    for (let last = ""; ; ) {
      const page = await all<{ id: string; name: string }>("SELECT id, name FROM artists WHERE id > ? ORDER BY id LIMIT 1000", last);
      if (!page.length) break;
      await indexCatalog(page.map((a) => ({ kind: "artist", id: a.id, text: a.name })));
      last = page[page.length - 1].id;
    }
    for (let last = ""; ; ) {
      const page = await all<{ id: string; title: string; artist_credit: string }>(
        "SELECT id, title, artist_credit FROM albums WHERE id > ? ORDER BY id LIMIT 1000",
        last,
      );
      if (!page.length) break;
      await indexCatalog(page.map((a) => ({ kind: "album", id: a.id, text: `${a.title} ${a.artist_credit}` })));
      last = page[page.length - 1].id;
    }
    await run("INSERT INTO meta (key, value) VALUES ('search_index', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", INDEX_VERSION);
  })().catch((e) => {
    building = null; // try again next time
    throw e;
  });
  return building;
}
