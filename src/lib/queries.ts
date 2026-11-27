import "server-only";
import { all, count as countOf, exists, get } from "./db";

export type AlbumCard = {
  id: string;
  title: string;
  artist_credit: string;
  artist_id: string | null;
  first_release_date: string;
  primary_type: string;
};

export type Album = AlbumCard & { secondary_types: string; artist_name: string | null };

export type Activity = {
  log_id: number;
  rating: number | null;
  liked: number;
  review: string | null;
  listened_on: string;
  relisten: number;
  created_at: string;
  user_id: number;
  username: string;
  display_name: string;
  album_id: string;
  title: string;
  artist_credit: string;
  first_release_date: string;
  like_count: number;
  comment_count: number;
  liked_by_me: number;
  review_hidden: number;
  imported: number;
};

export type Member = { id: number; username: string; display_name: string; bio: string; role?: string; suspended_at?: string | null };

const CARD = "a.id, a.title, a.artist_credit, a.artist_id, a.first_release_date, a.primary_type";

// Review text hidden by a moderator comes back as null everywhere; the entry and rating remain.
const ACTIVITY = `
  l.id AS log_id, l.rating, l.liked, CASE WHEN l.hidden_at IS NULL THEN l.review END AS review,
  l.hidden_at IS NOT NULL AS review_hidden, l.listened_on, l.relisten, l.imported, l.created_at,
  u.id AS user_id, u.username, u.display_name,
  a.id AS album_id, a.title, a.artist_credit, a.first_release_date,
  (SELECT COUNT(*) FROM review_likes rl WHERE rl.log_id = l.id) AS like_count,
  (SELECT COUNT(*) FROM comments c WHERE c.log_id = l.id AND c.hidden_at IS NULL) AS comment_count,
  EXISTS (SELECT 1 FROM review_likes rl WHERE rl.log_id = l.id AND rl.user_id = ?) AS liked_by_me
  FROM logs l JOIN users u ON u.id = l.user_id JOIN albums a ON a.id = l.album_id`;

/**
 * The author (alias u) may be shown to the viewer: not suspended, not blocked or muted by the viewer,
 * and hasn't blocked the viewer. Takes one parameter, the viewer's id (0 when signed out).
 */
const VISIBLE = "u.suspended_at IS NULL AND u.id NOT IN (SELECT hidden_id FROM hidden_pairs WHERE viewer_id = ?)";

/** Reviews that are listed publicly: text present and not hidden by a moderator. */
const LISTED_REVIEW = "l.review IS NOT NULL AND l.review <> '' AND l.hidden_at IS NULL";

/* ---------- Albums ---------- */

export const getAlbum = (id: string) =>
  get<Album>(
    `SELECT ${CARD}, a.secondary_types, ar.name AS artist_name
       FROM albums a LEFT JOIN artists ar ON ar.id = a.artist_id WHERE a.id = ?`,
    id,
  );

export const getTracks = (id: string) =>
  all<{ disc: number; position: number; title: string; length_ms: number | null }>(
    "SELECT disc, position, title, length_ms FROM tracks WHERE album_id = ? ORDER BY disc, position",
    id,
  );

/** Public numbers count only established members' ratings (`counted`, see src/lib/trust.ts). */
export async function albumStats(id: string) {
  const [rows, likes, listeners] = await Promise.all([
    all<{ rating: number; n: number }>(
      "SELECT rating, COUNT(*) AS n FROM ratings WHERE album_id = ? AND rating IS NOT NULL AND counted = 1 GROUP BY rating",
      id,
    ),
    countOf("SELECT COUNT(*) AS n FROM ratings WHERE album_id = ? AND liked = 1 AND counted = 1", id),
    countOf("SELECT COUNT(DISTINCT user_id) AS n FROM logs WHERE album_id = ?", id),
  ]);
  const histogram = Array<number>(10).fill(0);
  let sum = 0;
  let count = 0;
  for (const r of rows) {
    histogram[r.rating - 1] = r.n;
    sum += r.rating * r.n;
    count += r.n;
  }
  return { avg: count ? sum / count / 2 : null, count, histogram, likes, listeners };
}

export async function myAlbumState(albumId: string, userId: number) {
  const [r, logs, queued, pinned] = await Promise.all([
    get<{ rating: number | null; liked: number }>("SELECT rating, liked FROM ratings WHERE user_id = ? AND album_id = ?", userId, albumId),
    countOf("SELECT COUNT(*) AS n FROM logs WHERE user_id = ? AND album_id = ?", userId, albumId),
    exists("SELECT 1 AS x FROM queue WHERE user_id = ? AND album_id = ?", userId, albumId),
    exists("SELECT 1 AS x FROM favorites WHERE user_id = ? AND album_id = ?", userId, albumId),
  ]);
  return { rating: r?.rating ?? null, liked: !!r?.liked, logs, queued, pinned };
}

export const friendsRatings = (albumId: string, userId: number) =>
  all<{ username: string; display_name: string; rating: number | null; liked: number }>(
    `SELECT u.username, u.display_name, r.rating, r.liked
       FROM follows f
       JOIN ratings r ON r.user_id = f.followee_id AND r.album_id = ?
       JOIN users u ON u.id = f.followee_id
      WHERE f.follower_id = ? AND ${VISIBLE} ORDER BY r.updated_at DESC LIMIT 12`,
    albumId, userId, userId,
  );

/**
 * The average rating from people the viewer follows (requirement D4). Shown before everyone's
 * average, so Liner leads with people you trust rather than a global score.
 */
export async function friendsAverage(albumId: string, userId: number): Promise<{ avg: number; count: number } | null> {
  const row = await get<{ avg: number | null; count: number }>(
    `SELECT AVG(r.rating) / 2.0 AS avg, COUNT(*) AS count
       FROM follows f
       JOIN ratings r ON r.user_id = f.followee_id AND r.album_id = ? AND r.rating IS NOT NULL
       JOIN users u ON u.id = f.followee_id
      WHERE f.follower_id = ? AND ${VISIBLE}`,
    albumId, userId, userId,
  );
  return row && row.count > 0 && row.avg !== null ? { avg: row.avg, count: row.count } : null;
}

export type AlbumReviews = {
  /** Full reviews from people the viewer follows, best first. */
  following: Activity[];
  /** Everyone else's full reviews, best first. */
  everyone: Activity[];
  /** One-liners, shown collapsed so they can't bury the reviews. */
  quick: Activity[];
};

/** Under this length, on one line, a review is a quick take. */
const QUICK_TAKE_CHARS = 140;

/**
 * An album's reviews, ranked so substance wins over one-liners chasing likes (AOTY's problem):
 * people the viewer follows first; then a blend of length (with diminishing returns) and likes,
 * with likes fading over a couple of months so an early joke can't sit on top forever.
 */
export async function albumReviews(albumId: string, meId: number): Promise<AlbumReviews> {
  const rows = await all<Activity & { followed: number }>(
    `SELECT x.*, EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = x.user_id) AS followed
       FROM (SELECT ${ACTIVITY} WHERE l.album_id = ? AND ${LISTED_REVIEW} AND ${VISIBLE} ORDER BY l.created_at DESC LIMIT 100) x`,
    meId, meId, albumId, meId,
  );
  const now = Date.now();
  const score = (r: Activity) => {
    const days = Math.max(0, (now - Date.parse(`${r.created_at.replace(" ", "T")}Z`)) / 864e5) || 0;
    const likes = Math.log2(1 + r.like_count) / Math.sqrt(1 + days / 45);
    const substance = Math.min(1.5, Math.log10(1 + (r.review?.length ?? 0) / 80));
    return likes + substance;
  };
  const isQuick = (r: Activity) => (r.review?.length ?? 0) < QUICK_TAKE_CHARS && !r.review?.includes("\n");
  const ranked = rows.map((r) => ({ r, s: score(r) })).sort((a, b) => b.s - a.s);
  const full = ranked.filter((x) => !isQuick(x.r));
  return {
    following: full.filter((x) => x.r.followed).map((x) => x.r).slice(0, 12),
    everyone: full.filter((x) => !x.r.followed).map((x) => x.r).slice(0, 12),
    quick: ranked
      .filter((x) => isQuick(x.r))
      .sort((a, b) => b.r.followed - a.r.followed || b.s - a.s)
      .map((x) => x.r)
      .slice(0, 20),
  };
}

/* ---------- Artists ---------- */

export type ArtistRow = {
  id: string;
  name: string;
  disambiguation: string;
  type: string;
  country: string;
  /** From Wikimedia Commons, shown with its credit and licence (src/lib/artist-photos.ts) */
  photo_url: string | null;
  photo_page: string | null;
  photo_credit: string | null;
  photo_license: string | null;
  photo_license_url: string | null;
};

export const getArtist = (id: string) =>
  get<ArtistRow>(
    `SELECT id, name, disambiguation, type, country, photo_url, photo_page, photo_credit, photo_license, photo_license_url
       FROM artists WHERE id = ?`,
    id,
  );

export const artistAlbums = (id: string) =>
  all<AlbumCard & { secondary_types: string; avg: number | null; count: number }>(
    `SELECT ${CARD}, a.secondary_types,
            (SELECT AVG(rating) / 2.0 FROM ratings r WHERE r.album_id = a.id AND r.rating IS NOT NULL AND r.counted = 1) AS avg,
            (SELECT COUNT(*) FROM ratings r WHERE r.album_id = a.id AND r.rating IS NOT NULL AND r.counted = 1) AS count
       FROM albums a WHERE a.artist_id = ?
      ORDER BY CASE WHEN a.first_release_date = '' THEN 1 ELSE 0 END, a.first_release_date DESC`,
    id,
  );

/* ---------- Discovery ---------- */

export async function popularAlbums(limit = 12) {
  const q = (window: string) =>
    all<AlbumCard & { n: number; avg: number | null }>(
      `SELECT ${CARD}, COUNT(*) AS n,
              (SELECT AVG(rating) / 2.0 FROM ratings r WHERE r.album_id = a.id AND r.rating IS NOT NULL AND r.counted = 1) AS avg
         FROM logs l JOIN albums a ON a.id = l.album_id
        WHERE l.created_at >= datetime('now', ?) AND l.imported = 0
        GROUP BY a.id ORDER BY n DESC, MAX(l.created_at) DESC LIMIT ?`,
      window, limit,
    );
  const week = await q("-7 days");
  return week.length >= Math.min(6, limit) ? week : q("-90 days");
}

/** Bayesian-weighted so a handful of ratings can't top the chart. */
export const highestRated = (limit = 12) =>
  all<AlbumCard & { avg: number; count: number }>(
    `WITH s AS (SELECT album_id, AVG(rating) AS r, COUNT(*) AS v FROM ratings WHERE rating IS NOT NULL AND counted = 1 GROUP BY album_id),
          c AS (SELECT AVG(rating) AS m FROM ratings WHERE rating IS NOT NULL AND counted = 1)
     SELECT ${CARD}, s.r / 2.0 AS avg, s.v AS count
       FROM s JOIN albums a ON a.id = s.album_id, c
      WHERE s.v >= 2
      ORDER BY (s.v * s.r + 3 * c.m) / (s.v + 3) DESC LIMIT ?`,
    limit,
  );

export const recentReviews = (meId: number, limit = 8) =>
  all<Activity>(
    `SELECT ${ACTIVITY} WHERE ${LISTED_REVIEW} AND ${VISIBLE} ORDER BY l.created_at DESC LIMIT ?`,
    meId, meId, limit,
  );

export const newReleases = (limit = 12) =>
  all<AlbumCard>(
    `SELECT ${CARD} FROM albums a
      WHERE a.first_release_date >= date('now', '-2 years') AND a.primary_type = 'Album'
        AND a.secondary_types = ''
      ORDER BY a.first_release_date DESC LIMIT ?`,
    limit,
  );

/* ---------- Feed ---------- */

export const feed = (meId: number, limit = 40) =>
  all<Activity>(
    `SELECT ${ACTIVITY}
      WHERE l.user_id IN (SELECT followee_id FROM follows WHERE follower_id = ?) AND l.imported = 0 AND ${VISIBLE}
      ORDER BY l.created_at DESC LIMIT ?`,
    meId, meId, meId, limit,
  );

export const suggestedMembers = (meId: number, limit = 4) =>
  all<Member & { logs: number }>(
    `SELECT u.id, u.username, u.display_name, u.bio, COUNT(l.id) AS logs
       FROM users u LEFT JOIN logs l ON l.user_id = u.id
      WHERE u.id <> ? AND u.id NOT IN (SELECT followee_id FROM follows WHERE follower_id = ?) AND ${VISIBLE}
      GROUP BY u.id ORDER BY logs DESC LIMIT ?`,
    meId, meId, meId, limit,
  );

/* ---------- Members ---------- */

export const getMember = (username: string) =>
  get<Member>("SELECT id, username, display_name, bio, role, suspended_at FROM users WHERE username = ?", username);

/** How the viewer and another member relate: blocks run both ways, mutes only from the viewer. */
export async function relationship(meId: number, otherId: number) {
  const [blocked, blockedBy, muted] = await Promise.all([
    exists("SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?", meId, otherId),
    exists("SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?", otherId, meId),
    exists("SELECT 1 AS x FROM mutes WHERE muter_id = ? AND muted_id = ?", meId, otherId),
  ]);
  return { blocked, blockedBy, muted };
}

export const blockedMembers = (meId: number) =>
  all<Member>(
    `SELECT u.id, u.username, u.display_name, u.bio FROM blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    meId,
  );

export const mutedMembers = (meId: number) =>
  all<Member>(
    `SELECT u.id, u.username, u.display_name, u.bio FROM mutes m JOIN users u ON u.id = m.muted_id
      WHERE m.muter_id = ? ORDER BY m.created_at DESC`,
    meId,
  );

export async function memberStats(userId: number) {
  const [logs, thisYear, reviews, followers, following] = await Promise.all([
    countOf("SELECT COUNT(*) AS n FROM logs WHERE user_id = ?", userId),
    countOf("SELECT COUNT(*) AS n FROM logs WHERE user_id = ? AND substr(listened_on, 1, 4) = strftime('%Y', 'now')", userId),
    countOf("SELECT COUNT(*) AS n FROM logs WHERE user_id = ? AND review IS NOT NULL AND review <> ''", userId),
    countOf("SELECT COUNT(*) AS n FROM follows WHERE followee_id = ?", userId),
    countOf("SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?", userId),
  ]);
  return { logs, thisYear, reviews, followers, following };
}

export const isFollowing = (me: number, them: number) =>
  exists("SELECT 1 AS x FROM follows WHERE follower_id = ? AND followee_id = ?", me, them);

export const favorites = (userId: number) =>
  all<AlbumCard & { position: number }>(
    `SELECT f.position, ${CARD} FROM favorites f JOIN albums a ON a.id = f.album_id
      WHERE f.user_id = ? ORDER BY f.position`,
    userId,
  );

export const memberLogs = (userId: number, meId: number, limit = 500) =>
  all<Activity>(
    `SELECT ${ACTIVITY} WHERE l.user_id = ? ORDER BY l.listened_on DESC, l.id DESC LIMIT ?`,
    meId, userId, limit,
  );

export const memberReviews = (userId: number, meId: number, limit = 6) =>
  all<Activity>(
    `SELECT ${ACTIVITY} WHERE l.user_id = ? AND ${LISTED_REVIEW}
      ORDER BY l.created_at DESC LIMIT ?`,
    meId, userId, limit,
  );

export async function ratingSpread(userId: number) {
  const rows = await all<{ rating: number; n: number }>(
    "SELECT rating, COUNT(*) AS n FROM ratings WHERE user_id = ? AND rating IS NOT NULL GROUP BY rating",
    userId,
  );
  const histogram = Array<number>(10).fill(0);
  for (const r of rows) histogram[r.rating - 1] = r.n;
  return histogram;
}

/* ---------- Reviews ---------- */

export const getReview = (logId: number, meId: number) =>
  get<Activity>(`SELECT ${ACTIVITY} WHERE l.id = ?`, meId, logId);

export const getComments = (logId: number, meId: number) =>
  all<{ id: number; body: string; created_at: string; username: string; display_name: string; user_id: number }>(
    `SELECT c.id, c.body, c.created_at, u.username, u.display_name, u.id AS user_id
       FROM comments c JOIN users u ON u.id = c.user_id
      WHERE c.log_id = ? AND c.hidden_at IS NULL AND ${VISIBLE} ORDER BY c.created_at`,
    logId, meId,
  );

/* ---------- Lists and queue ---------- */

export type ListSummary = {
  id: number;
  title: string;
  description: string;
  ranked: number;
  username: string;
  display_name: string;
  count: number;
  preview: string | null;
};

const LIST_SUMMARY = `
  l.id, l.title, l.description, l.ranked, u.username, u.display_name,
  (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id) AS count,
  (SELECT group_concat(album_id) FROM (SELECT album_id FROM list_items i WHERE i.list_id = l.id ORDER BY position LIMIT 4)) AS preview
  FROM lists l JOIN users u ON u.id = l.user_id`;

/** A member's lists. Lists hidden by moderators are shown only to their owner. */
export const memberLists = (userId: number, viewerId: number) =>
  all<ListSummary>(
    `SELECT ${LIST_SUMMARY} WHERE l.user_id = ? AND (l.hidden_at IS NULL OR l.user_id = ?) ORDER BY l.updated_at DESC`,
    userId, viewerId,
  );

export const recentLists = (meId: number, limit = 6) =>
  all<ListSummary>(
    `SELECT ${LIST_SUMMARY} WHERE (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id) > 0
        AND l.hidden_at IS NULL AND ${VISIBLE}
      ORDER BY l.updated_at DESC LIMIT ?`,
    meId, limit,
  );

export const getList = (id: number) =>
  get<{ id: number; title: string; description: string; ranked: number; user_id: number; username: string; display_name: string; updated_at: string; hidden_at: string | null; suspended_at: string | null }>(
    `SELECT l.id, l.title, l.description, l.ranked, l.user_id, l.updated_at, l.hidden_at, u.username, u.display_name, u.suspended_at
       FROM lists l JOIN users u ON u.id = l.user_id WHERE l.id = ?`,
    id,
  );

export const listItems = (id: number) =>
  all<AlbumCard & { position: number; note: string }>(
    `SELECT i.position, i.note, ${CARD} FROM list_items i JOIN albums a ON a.id = i.album_id
      WHERE i.list_id = ? ORDER BY i.position`,
    id,
  );

export const myListsFor = (userId: number, albumId: string) =>
  all<{ id: number; title: string; has_album: number }>(
    `SELECT l.id, l.title, EXISTS (SELECT 1 FROM list_items i WHERE i.list_id = l.id AND i.album_id = ?) AS has_album
       FROM lists l WHERE l.user_id = ? ORDER BY l.updated_at DESC`,
    albumId, userId,
  );

export const queueFor = (userId: number) =>
  all<AlbumCard & { added_at: string }>(
    `SELECT ${CARD}, q.added_at FROM queue q JOIN albums a ON a.id = q.album_id
      WHERE q.user_id = ? ORDER BY q.added_at DESC`,
    userId,
  );

/* ---------- Search ---------- */

/** Members for the search box, by username or display name. Albums and artists are in src/lib/search.ts. */
export function searchMembers(q: string) {
  const like = `%${q.replace(/[%_]/g, "").trim()}%`;
  return all<{ username: string; display_name: string }>(
    "SELECT username, display_name FROM users WHERE (username LIKE ? OR display_name LIKE ?) AND suspended_at IS NULL LIMIT 4",
    like, like,
  );
}

/* ---------- Taste match ---------- */

export type TasteMatch = { score: number | null; overlap: number; bothLoved: AlbumCard[] };

/**
 * How closely two members' ratings agree, as 0–100. Each album both have rated scores
 * 1 − |difference| / 4.5 stars; the mean is pulled toward 50% for small overlaps so that
 * three shared albums can't claim a perfect match. Needs at least three shared albums.
 */
export async function tasteMatch(meId: number, otherId: number): Promise<TasteMatch> {
  const [rows, bothLoved] = await Promise.all([
    all<{ album_id: string; a: number; b: number }>(
    `SELECT r1.album_id, r1.rating AS a, r2.rating AS b
       FROM ratings r1 JOIN ratings r2 ON r2.album_id = r1.album_id AND r2.user_id = ?
      WHERE r1.user_id = ? AND r1.rating IS NOT NULL AND r2.rating IS NOT NULL`,
      otherId, meId,
    ),
    all<AlbumCard>(
    `SELECT ${CARD} FROM ratings r1
       JOIN ratings r2 ON r2.album_id = r1.album_id AND r2.user_id = ?
       JOIN albums a ON a.id = r1.album_id
      WHERE r1.user_id = ? AND r1.rating >= 8 AND r2.rating >= 8
      ORDER BY r1.rating + r2.rating DESC LIMIT 4`,
      otherId, meId,
    ),
  ]);
  if (rows.length < 3) return { score: null, overlap: rows.length, bothLoved };
  const agreement = rows.reduce((s, r) => s + (1 - Math.abs(r.a - r.b) / 9), 0);
  const PRIOR = 5;
  const score = Math.round(((agreement + 0.5 * PRIOR) / (rows.length + PRIOR)) * 100);
  return { score, overlap: rows.length, bothLoved };
}

/* ---------- Notifications ---------- */

export type Notification = {
  id: number;
  type: "follow" | "like" | "comment";
  read_at: string | null;
  created_at: string;
  username: string;
  display_name: string;
  log_id: number | null;
  album_title: string | null;
  comment: string | null;
  is_new: number;
};

export const unreadCount = (meId: number) =>
  countOf(
    `SELECT COUNT(*) AS n FROM notifications n JOIN users u ON u.id = n.actor_id
      WHERE n.user_id = ? AND n.read_at IS NULL AND ${VISIBLE}`,
    meId, meId,
  );

export const notificationsFor = (meId: number, limit = 60) =>
  all<Notification>(
    `SELECT n.id, n.type, n.read_at, n.created_at, u.username, u.display_name, n.log_id,
            (n.read_at IS NULL OR n.read_at >= datetime('now', '-2 minutes')) AS is_new,
            a.title AS album_title, CASE WHEN c.hidden_at IS NULL THEN c.body END AS comment
       FROM notifications n
       JOIN users u ON u.id = n.actor_id
       LEFT JOIN logs l ON l.id = n.log_id
       LEFT JOIN albums a ON a.id = l.album_id
       LEFT JOIN comments c ON c.id = n.comment_id
      WHERE n.user_id = ? AND ${VISIBLE}
      ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
    meId, meId, limit,
  );

/* ---------- Track ratings ---------- */

/** `avg` is null when only the viewer (or members who don't count yet) rated the track. */
export type TrackStat = { disc: number; position: number; avg: number | null; count: number; mine: number | null };

/** Per-track averages (in stars) and the viewer's own track ratings for an album. */
export const trackStats = (albumId: string, meId: number) =>
  all<TrackStat>(
    `SELECT tr.disc, tr.position,
            AVG(CASE WHEN tr.counted = 1 THEN tr.rating END) / 2.0 AS avg,
            COUNT(CASE WHEN tr.counted = 1 THEN 1 END) AS count,
            MAX(CASE WHEN tr.user_id = ? THEN tr.rating END) AS mine
       FROM track_ratings tr
      WHERE tr.album_id = ?
      GROUP BY tr.disc, tr.position`,
    meId, albumId,
  );
