import "server-only";
import { all, count, exists, get, run } from "./db";
import { trustedSql } from "./trust-rule";

/**
 * Keeping public averages honest, after Sputnikmusic's trouble with alternate accounts:
 *
 * - A member's ratings count toward public averages only once their account is established
 *   (src/lib/trust-rule.ts). Each rating carries a `counted` mark so averages stay a cheap read.
 * - A sudden wave of ratings on one album, mostly from accounts under a month old, is flagged for
 *   a moderator, who can stop those accounts counting (and undo that).
 */

/** Re-decides whether a member counts and re-marks their ratings if that changed. */
export async function refreshTrust(userId: number) {
  const row = await get<{ trusted: number; should: number }>(`SELECT u.trusted, ${trustedSql("u")} AS should FROM users u WHERE u.id = ?`, userId);
  if (!row || !!row.trusted === !!row.should) return;
  const v = row.should ? 1 : 0;
  await run("UPDATE users SET trusted = ? WHERE id = ?", v, userId);
  await run("UPDATE ratings SET counted = ? WHERE user_id = ?", v, userId);
  await run("UPDATE track_ratings SET counted = ? WHERE user_id = ?", v, userId);
}

const BURST_MIN = 5; // ratings from newer accounts within a day
const BURST_SHARE = 0.6; // and most of that day's ratings

/**
 * Flags an album when, over the last day, at least five of its ratings, and most of them, came from
 * accounts under a month old. At most one flag per album a week. Called after each rating.
 */
export async function checkRatingBurst(albumId: string) {
  // A newer account: under a month old, and not a moderator
  const fresh = "(u.created_at > datetime('now', '-30 days') AND u.role <> 'moderator')";
  const day = await get<{ total: number; fresh: number; fresh_avg: number | null; fresh_ids: string | null }>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(${fresh}), 0) AS fresh,
            AVG(CASE WHEN ${fresh} THEN r.rating END) AS fresh_avg,
            group_concat(CASE WHEN ${fresh} THEN u.id END) AS fresh_ids
       FROM ratings r JOIN users u ON u.id = r.user_id
      WHERE r.album_id = ? AND r.rating IS NOT NULL AND r.updated_at > datetime('now', '-1 day')`,
    albumId,
  );
  if (!day || day.fresh < BURST_MIN || day.fresh < BURST_SHARE * day.total) return;
  if (await exists("SELECT 1 AS x FROM rating_flags WHERE album_id = ? AND created_at > datetime('now', '-7 days')", albumId)) return;
  const before = await get<{ avg: number | null; n: number }>(
    `SELECT AVG(rating) AS avg, COUNT(*) AS n FROM ratings
      WHERE album_id = ? AND rating IS NOT NULL AND counted = 1 AND updated_at <= datetime('now', '-1 day')`,
    albumId,
  );
  const stars = (r: number | null) => (r === null ? "–" : `${(r / 2).toFixed(1)}★`);
  const summary =
    `${day.fresh} of ${day.total} ratings in the past day came from accounts under a month old, averaging ${stars(day.fresh_avg)}. ` +
    (before?.n ? `Before that: ${stars(before.avg)} from ${before.n} counted ${before.n === 1 ? "rating" : "ratings"}.` : "It had no counted ratings before.");
  await run("INSERT INTO rating_flags (album_id, summary, user_ids) VALUES (?, ?, ?)", albumId, summary, day.fresh_ids ?? "");
}

export type RatingFlag = {
  id: number;
  album_id: string;
  title: string;
  artist_credit: string;
  summary: string;
  status: "open" | "excluded" | "dismissed";
  created_at: string;
  resolved_at: string | null;
  moderator: string | null;
  members: { username: string; display_name: string }[];
};

type FlagRow = Omit<RatingFlag, "members"> & { user_ids: string };

const idsOf = (list: string) => list.split(",").map(Number).filter(Boolean);

async function withMembers(rows: FlagRow[]): Promise<RatingFlag[]> {
  return Promise.all(
    rows.map(async ({ user_ids, ...f }) => {
      const ids = idsOf(user_ids).slice(0, 50);
      const members = ids.length
        ? await all<{ username: string; display_name: string }>(`SELECT username, display_name FROM users WHERE id IN (${ids.map(() => "?").join(", ")})`, ...ids)
        : [];
      return { ...f, members };
    }),
  );
}

const FLAG_FIELDS = `f.id, f.album_id, a.title, a.artist_credit, f.summary, f.user_ids, f.status, f.created_at, f.resolved_at, m.username AS moderator
  FROM rating_flags f JOIN albums a ON a.id = f.album_id LEFT JOIN users m ON m.id = f.resolved_by`;

export const openRatingFlags = async () => withMembers(await all<FlagRow>(`SELECT ${FLAG_FIELDS} WHERE f.status = 'open' ORDER BY f.created_at`));
export const resolvedRatingFlags = async (limit = 10) =>
  withMembers(await all<FlagRow>(`SELECT ${FLAG_FIELDS} WHERE f.status <> 'open' ORDER BY f.resolved_at DESC LIMIT ?`, limit));
export const openRatingFlagCount = () => count("SELECT COUNT(*) AS n FROM rating_flags WHERE status = 'open'");

/** The accounts named in a flag. */
export async function flagMembers(flagId: number): Promise<number[]> {
  const f = await get<{ user_ids: string }>("SELECT user_ids FROM rating_flags WHERE id = ?", flagId);
  return idsOf(f?.user_ids ?? "");
}
