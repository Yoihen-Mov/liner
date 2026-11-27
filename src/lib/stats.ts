import "server-only";
import { all, count, get } from "./db";
import type { AlbumCard } from "./queries";

/**
 * Listening stats (requirement U2) for one member, for a single year or all time.
 * Imported history counts: it's real listening, it just stays out of feeds.
 */

type Scope = { userId: number; year: number | null };

const CARD = "a.id, a.title, a.artist_credit, a.artist_id, a.first_release_date, a.primary_type";

/** SQL fragment and parameters limiting logs (alias l) to the member and, optionally, a year. */
function scope({ userId, year }: Scope): [string, (number | string)[]] {
  return year ? ["l.user_id = ? AND substr(l.listened_on, 1, 4) = ?", [userId, String(year)]] : ["l.user_id = ?", [userId]];
}

export async function statYears(userId: number): Promise<number[]> {
  const rows = await all<{ y: string }>("SELECT DISTINCT substr(listened_on, 1, 4) AS y FROM logs WHERE user_id = ? ORDER BY y DESC", userId);
  return rows.map((r) => Number(r.y));
}

export type Totals = {
  logs: number;
  albums: number;
  artists: number;
  reviews: number;
  liked: number;
  relistens: number;
  avg: number | null;
  firstNew: number; // albums logged for the first time in this period
};

export async function totals(s: Scope): Promise<Totals> {
  const [where, p] = scope(s);
  const [t, firstNewInYear] = await Promise.all([
    get<Omit<Totals, "firstNew">>(
    `SELECT COUNT(*) AS logs, COUNT(DISTINCT l.album_id) AS albums, COUNT(DISTINCT a.artist_id) AS artists,
            COALESCE(SUM(l.review IS NOT NULL AND l.review <> '' AND l.hidden_at IS NULL), 0) AS reviews,
            COALESCE(SUM(l.liked), 0) AS liked, COALESCE(SUM(l.relisten), 0) AS relistens,
            AVG(l.rating) / 2.0 AS avg
       FROM logs l JOIN albums a ON a.id = l.album_id WHERE ${where}`,
      ...p,
    ),
    s.year
      ? count(
          `SELECT COUNT(*) AS n FROM (SELECT album_id, MIN(listened_on) AS first FROM logs WHERE user_id = ? GROUP BY album_id)
            WHERE substr(first, 1, 4) = ?`,
          s.userId, String(s.year),
        )
      : null,
  ]);
  return { ...t!, firstNew: firstNewInYear ?? t!.albums };
}

/** Logs per month (12 values) for a year, or per year for all time. */
export async function activity(s: Scope): Promise<{ label: string; key: string; n: number }[]> {
  const [where, p] = scope(s);
  if (s.year) {
    const rows = await all<{ m: number; n: number }>(
      `SELECT CAST(substr(l.listened_on, 6, 2) AS INTEGER) AS m, COUNT(*) AS n FROM logs l WHERE ${where} GROUP BY m`,
      ...p,
    );
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return MONTHS.map((label, i) => ({ label, key: `${s.year}-${String(i + 1).padStart(2, "0")}`, n: rows.find((r) => r.m === i + 1)?.n ?? 0 }));
  }
  const rows = await all<{ y: string; n: number }>(
    `SELECT substr(l.listened_on, 1, 4) AS y, COUNT(*) AS n FROM logs l WHERE ${where} GROUP BY y ORDER BY y`,
    ...p,
  );
  return rows.map((r) => ({ label: r.y, key: r.y, n: r.n }));
}

export async function ratingSpread(s: Scope): Promise<number[]> {
  const [where, p] = scope(s);
  const rows = await all<{ r: number; n: number }>(
    `SELECT l.rating AS r, COUNT(*) AS n FROM logs l WHERE ${where} AND l.rating IS NOT NULL GROUP BY l.rating`,
    ...p,
  );
  const out = Array<number>(10).fill(0);
  for (const r of rows) out[r.r - 1] = r.n;
  return out;
}

export const topArtists = (s: Scope, limit = 8) => {
  const [where, p] = scope(s);
  return all<{ id: string; name: string; n: number; albums: number; avg: number | null }>(
    `SELECT ar.id, ar.name, COUNT(*) AS n, COUNT(DISTINCT l.album_id) AS albums, AVG(l.rating) / 2.0 AS avg
       FROM logs l JOIN albums a ON a.id = l.album_id JOIN artists ar ON ar.id = a.artist_id
      WHERE ${where} GROUP BY ar.id ORDER BY n DESC, avg DESC LIMIT ?`,
    ...p, limit,
  );
};

/** Genres by number of distinct albums logged, plus how many albums have genre data yet. */
export async function topGenres(s: Scope, limit = 8) {
  const [where, p] = scope(s);
  const [rows, withGenres] = await Promise.all([
    all<{ genre: string; n: number }>(
    `SELECT g.genre, COUNT(DISTINCT l.album_id) AS n FROM logs l JOIN album_genres g ON g.album_id = l.album_id
      WHERE ${where} GROUP BY g.genre ORDER BY n DESC, g.genre LIMIT ?`,
      ...p, limit,
    ),
    count(`SELECT COUNT(DISTINCT l.album_id) AS n FROM logs l JOIN album_genres g ON g.album_id = l.album_id WHERE ${where}`, ...p),
  ]);
  return { rows, withGenres };
}

export const decades = (s: Scope) => {
  const [where, p] = scope(s);
  return all<{ decade: number; n: number }>(
    `SELECT (CAST(substr(a.first_release_date, 1, 4) AS INTEGER) / 10) * 10 AS decade, COUNT(DISTINCT l.album_id) AS n
       FROM logs l JOIN albums a ON a.id = l.album_id
      WHERE ${where} AND a.first_release_date <> '' GROUP BY decade ORDER BY decade`,
    ...p,
  );
};

/** The member's favourite albums in the period: best rating, then liked, then most logged. */
export const topRated = (s: Scope, limit = 6, releasedInYear = false) => {
  const [where, p] = scope(s);
  const released = releasedInYear && s.year ? "AND substr(a.first_release_date, 1, 4) = ?" : "";
  return all<AlbumCard & { rating: number; liked: number; n: number }>(
    `SELECT ${CARD}, MAX(l.rating) AS rating, MAX(l.liked) AS liked, COUNT(*) AS n
       FROM logs l JOIN albums a ON a.id = l.album_id
      WHERE ${where} AND l.rating IS NOT NULL ${released}
      GROUP BY a.id ORDER BY rating DESC, liked DESC, n DESC, MAX(l.listened_on) DESC LIMIT ?`,
    ...p, ...(released ? [String(s.year)] : []), limit,
  );
};

export const mostLogged = (s: Scope, limit = 6) => {
  const [where, p] = scope(s);
  return all<AlbumCard & { n: number }>(
    `SELECT ${CARD}, COUNT(*) AS n FROM logs l JOIN albums a ON a.id = l.album_id
      WHERE ${where} GROUP BY a.id HAVING n >= 2 ORDER BY n DESC, MAX(l.listened_on) DESC LIMIT ?`,
    ...p, limit,
  );
};

/**
 * How the member's ratings compare with everyone else's on the same albums, in stars.
 * Positive means more generous than the crowd. Needs five or more comparable albums.
 */
export async function generosity(s: Scope): Promise<{ diff: number; albums: number } | null> {
  const [where, p] = scope(s);
  const row = await get<{ diff: number | null; albums: number }>(
    `SELECT AVG(mine.r - others.r) / 2.0 AS diff, COUNT(*) AS albums FROM
       (SELECT l.album_id, AVG(l.rating) AS r FROM logs l WHERE ${where} AND l.rating IS NOT NULL GROUP BY l.album_id) mine
       JOIN (SELECT album_id, AVG(rating) AS r FROM ratings WHERE user_id <> ? AND rating IS NOT NULL AND counted = 1 GROUP BY album_id) others
         ON others.album_id = mine.album_id`,
    ...p, s.userId,
  );
  return row && row.diff !== null && row.albums >= 5 ? { diff: row.diff, albums: row.albums } : null;
}

/**
 * The person the member follows whose taste matches theirs best. Same formula as tasteMatch in
 * queries.ts (agreement pulled toward 50% by a prior of 5, at least three shared albums), in one query.
 */
export async function closestFollow(userId: number) {
  const rows = await all<{ username: string; display_name: string; overlap: number; agreement: number }>(
    `SELECT u.username, u.display_name, COUNT(*) AS overlap, SUM(1 - ABS(r1.rating - r2.rating) / 9.0) AS agreement
       FROM follows f
       JOIN users u ON u.id = f.followee_id AND u.suspended_at IS NULL
       JOIN ratings r1 ON r1.user_id = f.follower_id AND r1.rating IS NOT NULL
       JOIN ratings r2 ON r2.user_id = f.followee_id AND r2.album_id = r1.album_id AND r2.rating IS NOT NULL
      WHERE f.follower_id = ?
      GROUP BY f.followee_id HAVING COUNT(*) >= 3`,
    userId,
  );
  const PRIOR = 5;
  let best: { username: string; display_name: string; score: number } | null = null;
  for (const r of rows) {
    const score = Math.round(((r.agreement + 0.5 * PRIOR) / (r.overlap + PRIOR)) * 100);
    if (!best || score > best.score) best = { username: r.username, display_name: r.display_name, score };
  }
  return best;
}

/** Album ids the member logged in the period, for the genre backfill. */
export const loggedAlbumIds = async (s: Scope) => {
  const [where, p] = scope(s);
  return (await all<{ id: string }>(`SELECT DISTINCT l.album_id AS id FROM logs l WHERE ${where} LIMIT 400`, ...p)).map((r) => r.id);
};

/** The current year by the database clock, so pages don't read the system clock while rendering. */
export const currentYear = async () => Number((await get<{ y: string }>("SELECT strftime('%Y', 'now') AS y"))!.y);

/** The month with the most logs in a year, or null. */
export async function busiestMonth(userId: number, year: number) {
  const months = await activity({ userId, year });
  const best = months.reduce((a, b) => (b.n > a.n ? b : a), months[0]);
  return best && best.n > 0 ? best : null;
}
