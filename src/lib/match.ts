/** How search compares names, shared by the word index, Liner's own results and the catalog search. */

/** Lowercase, without accents or punctuation: "Tyler, The Creator" → "tyler the creator". */
export const normalize = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The distinct words of a name, as stored in the search index. */
export const words = (s: string) => [...new Set(normalize(s).split(" ").filter((w) => w && w.length <= 40))];

/**
 * How well a name matches the search (already normalized): 3 the whole name, 2 the start of the
 * name (ignoring a leading "the"), 1 every word typed starts a word of the name, 0 no match.
 */
export const matchTier = (name: string, q: string) => tierOf(normalize(name), q);

/** matchTier for a name that's already normalized: the browser normalizes its index once, not per keystroke. */
export function tierOf(n: string, q: string): number {
  if (!n) return 0;
  if (n === q || n === `the ${q}`) return 3;
  if (n.startsWith(q) || n.startsWith(`the ${q}`)) return 2;
  const ws = n.split(" ");
  return q.split(" ").every((w) => ws.some((x) => x.startsWith(w))) ? 1 : 0;
}

/** An album matches on its title, or on artist and title together ("tyler igor"). */
export const albumTier = (title: string, artist: string, q: string) =>
  Math.max(matchTier(title, q), matchTier(`${artist} ${title}`, q), matchTier(`${title} ${artist}`, q));
