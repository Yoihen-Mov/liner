import "server-only";
import { all, get } from "./db";
import type { TargetType } from "./safety";

export { REPORT_REASONS, RESPONSE_HOURS, TARGET_TYPES, type TargetType } from "./safety";

export type ReportTarget = {
  label: string;
  body: string;
  href: string;
  author: { id: number; username: string; display_name: string; suspended: boolean } | null;
  hidden: boolean;
};

/** What a report points at, as a moderator needs to see it. Null if it no longer exists. */
export function reportTarget(type: TargetType, id: number): ReportTarget | null {
  type Row = { body: string | null; hidden_at: string | null; uid: number; username: string; display_name: string; suspended_at: string | null };
  const author = (r: Row) => ({ id: r.uid, username: r.username, display_name: r.display_name, suspended: !!r.suspended_at });
  if (type === "review") {
    const r = get<Row & { title: string }>(
      `SELECT l.review AS body, l.hidden_at, a.title, u.id AS uid, u.username, u.display_name, u.suspended_at
         FROM logs l JOIN albums a ON a.id = l.album_id JOIN users u ON u.id = l.user_id WHERE l.id = ?`,
      id,
    );
    return r ? { label: `Review of ${r.title}`, body: r.body ?? "", href: `/review/${id}`, author: author(r), hidden: !!r.hidden_at } : null;
  }
  if (type === "comment") {
    const r = get<Row & { log_id: number }>(
      `SELECT c.body, c.hidden_at, c.log_id, u.id AS uid, u.username, u.display_name, u.suspended_at
         FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?`,
      id,
    );
    return r ? { label: "Comment", body: r.body ?? "", href: `/review/${r.log_id}`, author: author(r), hidden: !!r.hidden_at } : null;
  }
  if (type === "list") {
    const r = get<Row & { title: string }>(
      `SELECT l.title, l.description AS body, l.hidden_at, u.id AS uid, u.username, u.display_name, u.suspended_at
         FROM lists l JOIN users u ON u.id = l.user_id WHERE l.id = ?`,
      id,
    );
    return r ? { label: `List: ${r.title}`, body: r.body ?? "", href: `/list/${id}`, author: author(r), hidden: !!r.hidden_at } : null;
  }
  const r = get<Row>(
    "SELECT bio AS body, NULL AS hidden_at, id AS uid, username, display_name, suspended_at FROM users WHERE id = ?",
    id,
  );
  return r ? { label: `Profile of ${r.display_name}`, body: r.body ?? "", href: `/u/${r.username}`, author: author(r), hidden: !!r.suspended_at } : null;
}

export type QueueItem = {
  target_type: TargetType;
  target_id: number;
  count: number;
  first_at: string;
  hours_open: number;
  target: ReportTarget | null;
  reports: { id: number; reason: string; details: string; created_at: string; reporter: string }[];
};

/** Open reports grouped by what they point at, oldest first so nothing waits past the target. */
export function reportQueue(): QueueItem[] {
  const groups = all<{ target_type: TargetType; target_id: number; count: number; first_at: string; hours_open: number }>(
    `SELECT target_type, target_id, COUNT(*) AS count, MIN(created_at) AS first_at,
            (julianday('now') - julianday(MIN(created_at))) * 24 AS hours_open
       FROM reports WHERE status = 'open' GROUP BY target_type, target_id ORDER BY first_at`,
  );
  return groups.map((g) => ({
    ...g,
    target: reportTarget(g.target_type, g.target_id),
    reports: all(
      `SELECT r.id, r.reason, r.details, r.created_at, u.username AS reporter
         FROM reports r JOIN users u ON u.id = r.reporter_id
        WHERE r.status = 'open' AND r.target_type = ? AND r.target_id = ? ORDER BY r.created_at`,
      g.target_type, g.target_id,
    ),
  }));
}

export const resolvedReports = (limit = 20) =>
  all<{ target_type: TargetType; target_id: number; status: string; resolution: string; resolved_at: string; moderator: string | null; count: number }>(
    `SELECT r.target_type, r.target_id, r.status, r.resolution, r.resolved_at, m.username AS moderator, COUNT(*) AS count
       FROM reports r LEFT JOIN users m ON m.id = r.resolved_by
      WHERE r.status <> 'open'
      GROUP BY r.target_type, r.target_id, r.resolved_at
      ORDER BY r.resolved_at DESC LIMIT ?`,
    limit,
  );

export const openReportCount = () =>
  get<{ n: number }>("SELECT COUNT(DISTINCT target_type || ':' || target_id) AS n FROM reports WHERE status = 'open'")!.n;
