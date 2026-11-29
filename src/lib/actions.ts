"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { createSession, destroySession, endOtherSessions, hashPassword, requireModerator, requireUser, verifyPassword, currentUser } from "./auth";
import { REPORT_REASONS, TARGET_TYPES, reportTarget, type TargetType } from "./moderation";
import { all, exists, get, run, tx, type Param } from "./db";
import { ensureAlbum, ensureAlbumQuick } from "./musicbrainz";
import { MAX_IMPORT_ITEMS, createImport, hasActiveImport, lastfmItems, runImport, type ImportItemInput } from "./imports";
import { mailProvider, resetEmail, sendMail } from "./mail";
import { RESET_MINUTES, canSendReset, clearResets, consumeResetToken, createResetToken } from "./resets";
import { checkRatingBurst, flagMembers, refreshTrust } from "./trust";
import { checkAccount, syncListening, type ListenService } from "./listening";
import { SITE_URL } from "./site";

/** `ok` carries a confirmation for forms that stay on the page. */
export type FormState = { error?: string; ok?: string } | undefined;

const USERNAME = /^[a-z0-9_]{3,20}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const readEmail = (form: FormData) => String(form.get("email") ?? "").trim().toLowerCase();
const validEmail = (email: string) => email.length <= 254 && EMAIL.test(email);
const PASSWORD_RULE = "Use at least 8 characters for your password.";

/* ---------- Accounts ---------- */

export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  const displayName = String(form.get("display_name") ?? "").trim() || username;
  const email = readEmail(form);
  const password = String(form.get("password") ?? "");
  if (!USERNAME.test(username)) return { error: "Usernames are 3–20 lowercase letters, numbers or underscores." };
  if (!validEmail(email)) return { error: "Enter your email, so you can reset your password if you forget it." };
  if (password.length < 8) return { error: PASSWORD_RULE };
  if (await get("SELECT 1 AS x FROM users WHERE username = ?", username)) return { error: "That username is taken." };
  const res = await run(
    "INSERT INTO users (username, display_name, password_hash, email) VALUES (?, ?, ?, ?)",
    username, displayName.slice(0, 40), hashPassword(password), email,
  );
  await createSession(Number(res.lastInsertRowid));
  redirect("/");
}

/**
 * "Forgot your password?" Sends a single-use link to the email on the account. The reply is the
 * same whether or not anything matched, and the lookup and sending happen after the response,
 * so neither the message nor the timing reveals who has an account.
 */
export async function requestPasswordReset(_prev: FormState, form: FormData): Promise<FormState> {
  const who = String(form.get("who") ?? "").trim().toLowerCase().replace(/^@/, "");
  if (!who) return { error: "Enter your username or email." };
  if (!mailProvider()) return { error: "This site can’t send email yet. Ask the person who runs it for a reset link." };
  after(async () => {
    const accounts = await all<{ id: number; username: string; email: string }>(
      "SELECT id, username, email FROM users WHERE suspended_at IS NULL AND email IS NOT NULL AND (username = ? OR email = ?)",
      who, who,
    );
    for (const a of accounts) {
      if (!(await canSendReset(a.id))) continue;
      const token = await createResetToken(a.id);
      try {
        await sendMail(resetEmail(a.email, a.username, `${SITE_URL}/reset?token=${token}`, RESET_MINUTES));
      } catch (e) {
        console.error("Password reset email failed", e);
      }
    }
  });
  return { ok: `If that matches an account with an email, a reset link is on its way. It works for ${RESET_MINUTES} minutes.` };
}

/** Sets a new password from a reset link, signs the member out everywhere else, and signs them in here. */
export async function resetPassword(_prev: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return { error: PASSWORD_RULE };
  if (password !== String(form.get("confirm") ?? "")) return { error: "Those two passwords don’t match." };
  const userId = await tx(async () => {
    const id = await consumeResetToken(token);
    if (!id) return undefined;
    await run("UPDATE users SET password_hash = ? WHERE id = ?", hashPassword(password), id);
    await run("DELETE FROM sessions WHERE user_id = ?", id);
    await clearResets(id);
    return id;
  });
  if (!userId) return { error: "This link has expired or was already used. Ask for a new one." };
  await createSession(userId);
  redirect("/");
}

export async function changePassword(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  const password = String(form.get("password") ?? "");
  const row = await get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", me.id);
  if (!row || !verifyPassword(String(form.get("current") ?? ""), row.password_hash)) return { error: "That isn’t your current password." };
  if (password.length < 8) return { error: PASSWORD_RULE };
  if (password !== String(form.get("confirm") ?? "")) return { error: "Those two passwords don’t match." };
  await run("UPDATE users SET password_hash = ? WHERE id = ?", hashPassword(password), me.id);
  await endOtherSessions(me.id);
  await clearResets(me.id);
  return { ok: "Password changed. You’re signed out on your other devices." };
}

/** The reset email controls the account, so changing it asks for the password. */
export async function changeEmail(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  const email = readEmail(form);
  if (!validEmail(email)) return { error: "That doesn’t look like an email address." };
  const row = await get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", me.id);
  if (!row || !verifyPassword(String(form.get("current") ?? ""), row.password_hash)) return { error: "That isn’t your current password." };
  await run("UPDATE users SET email = ? WHERE id = ?", email, me.id);
  await clearResets(me.id); // links already sent to the old address stop working
  refresh();
  return { ok: "Email saved." };
}

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const user = await get<{ id: number; password_hash: string; suspended_at: string | null }>(
    "SELECT id, password_hash, suspended_at FROM users WHERE username = ?",
    username,
  );
  if (!user || !verifyPassword(password, user.password_hash)) return { error: "That username and password don't match." };
  if (user.suspended_at) return { error: "This account is suspended for breaking the community guidelines." };
  await createSession(user.id);
  const next = String(form.get("next") ?? "/");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function signOut() {
  await destroySession();
  redirect("/");
}

/* ---------- Logging ---------- */

export type LogInput = {
  albumId: string;
  listenedOn: string;
  rating: number | null;
  liked: boolean;
  review: string;
  relisten: boolean;
  /** Optional per-track ratings (half-stars 1..10). Latest rating per track wins. */
  trackRatings?: { disc: number; position: number; rating: number }[];
};

export type LogTrack = { disc: number; position: number; title: string; length_ms: number | null; rating: number | null };

/** Tracks for the log sheet's "Rate tracks" section, with the member's existing track ratings. */
export async function loadTracksForLog(albumId: string): Promise<LogTrack[]> {
  const me = await currentUser();
  if (!me) return [];
  try {
    if (!(await ensureAlbum(albumId))) return [];
  } catch {
    // Catalog unreachable: fall back to whatever tracks are already stored
  }
  return all<LogTrack>(
    `SELECT t.disc, t.position, t.title, t.length_ms, tr.rating
       FROM tracks t
       LEFT JOIN track_ratings tr ON tr.album_id = t.album_id AND tr.disc = t.disc AND tr.position = t.position AND tr.user_id = ?
      WHERE t.album_id = ? ORDER BY t.disc, t.position`,
    me.id, albumId,
  );
}

export async function saveLog(input: LogInput): Promise<{ ok: true; logId: number } | { ok: false; error: string }> {
  const me = await currentUser();
  if (!me) return { ok: false, error: "Sign in to log music." };

  const rating = input.rating === null ? null : Math.round(input.rating);
  if (rating !== null && (rating < 1 || rating > 10)) return { ok: false, error: "Ratings run from half a star to five." };
  if (!DATE.test(input.listenedOn)) return { ok: false, error: "Pick the date you listened." };
  // Allow one day of slack so members ahead of UTC can log "today"
  const latest = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  if (input.listenedOn > latest) return { ok: false, error: "That date is in the future." };
  const review = input.review.trim().slice(0, 10_000);

  if (!(await ensureAlbumQuick(input.albumId))) return { ok: false, error: "We couldn't find that album." };

  const logId = await tx(async () => {
    const res = await run(
      `INSERT INTO logs (user_id, album_id, listened_on, rating, liked, review, relisten)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      me.id, input.albumId, input.listenedOn, rating, input.liked ? 1 : 0, review || null, input.relisten ? 1 : 0,
    );
    // Latest opinion wins: keep the previous rating if this log has none. `counted` follows the
    // member's standing, so a brand-new account's rating doesn't move the public average yet
    await run(
      `INSERT INTO ratings (user_id, album_id, rating, liked, updated_at, counted)
       VALUES (?, ?, ?, ?, datetime('now'), (SELECT trusted FROM users WHERE id = ?))
       ON CONFLICT(user_id, album_id) DO UPDATE SET
         rating = COALESCE(excluded.rating, ratings.rating), liked = excluded.liked, updated_at = excluded.updated_at,
         counted = excluded.counted`,
      me.id, input.albumId, rating, input.liked ? 1 : 0, me.id,
    );
    await run("DELETE FROM queue WHERE user_id = ? AND album_id = ?", me.id, input.albumId);
    const tracks = (input.trackRatings ?? [])
      .slice(0, 200)
      .map((t) => ({ disc: Math.round(t.disc), position: Math.round(t.position), rating: Math.round(t.rating) }))
      .filter((t) => t.rating >= 1 && t.rating <= 10);
    // One statement per 100 tracks; the join keeps only tracks that exist on this album, and later entries win
    for (let i = 0; i < tracks.length; i += 100) {
      const chunk = tracks.slice(i, i + 100);
      await run(
        `INSERT INTO track_ratings (user_id, album_id, disc, position, rating, counted)
         SELECT ?, t.album_id, t.disc, t.position, v.column3, (SELECT trusted FROM users WHERE id = ?)
           FROM (VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}) v
           JOIN tracks t ON t.album_id = ? AND t.disc = v.column1 AND t.position = v.column2
          WHERE true
         ON CONFLICT(user_id, album_id, disc, position) DO UPDATE SET
           rating = excluded.rating, updated_at = datetime('now'), counted = excluded.counted`,
        me.id, me.id, ...chunk.flatMap((t): Param[] => [t.disc, t.position, t.rating]), input.albumId,
      );
    }
    return Number(res.lastInsertRowid);
  });

  // A newer account may have just become established; once it has, this check is skipped
  if (!me.trusted) await refreshTrust(me.id);
  if (rating !== null) after(() => checkRatingBurst(input.albumId).catch((e) => console.error("Rating burst check failed", e)));
  refresh();
  return { ok: true, logId };
}

export async function deleteLog(logId: number) {
  const me = await requireUser();
  const log = await get<{ album_id: string }>("SELECT album_id FROM logs WHERE id = ? AND user_id = ?", logId, me.id);
  if (!log) return;
  await tx(async () => {
    // Spelled out rather than left to ON DELETE CASCADE: a hosted database doesn't promise foreign keys are on
    await run("DELETE FROM notifications WHERE log_id = ? OR comment_id IN (SELECT id FROM comments WHERE log_id = ?)", logId, logId);
    await run("DELETE FROM comments WHERE log_id = ?", logId);
    await run("DELETE FROM review_likes WHERE log_id = ?", logId);
    await run("DELETE FROM logs WHERE id = ?", logId);
    const latest = await get<{ rating: number | null; liked: number }>(
      `SELECT rating, liked FROM logs WHERE user_id = ? AND album_id = ? AND rating IS NOT NULL
        ORDER BY listened_on DESC, id DESC LIMIT 1`,
      me.id, log.album_id,
    );
    if (latest) {
      await run("UPDATE ratings SET rating = ?, liked = ? WHERE user_id = ? AND album_id = ?", latest.rating, latest.liked, me.id, log.album_id);
    } else if (!await get("SELECT 1 AS x FROM logs WHERE user_id = ? AND album_id = ?", me.id, log.album_id)) {
      await run("DELETE FROM ratings WHERE user_id = ? AND album_id = ?", me.id, log.album_id);
    }
  });
  redirect(`/u/${me.username}/diary`);
}

/* ---------- Social ---------- */

/** True if either member has blocked the other. Blocked pairs can't follow, like or comment. */
const blockedEitherWay = (a: number, b: number) =>
  exists("SELECT 1 AS x FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)", a, b, b, a);

const logAuthor = async (logId: number) => (await get<{ user_id: number }>("SELECT user_id FROM logs WHERE id = ?", logId))?.user_id;

export async function toggleReviewLike(logId: number) {
  const me = await requireUser();
  const author = await logAuthor(logId);
  if (author === undefined || (await blockedEitherWay(me.id, author))) return;
  const res = await run("DELETE FROM review_likes WHERE log_id = ? AND user_id = ?", logId, me.id);
  if (res.changes === 0) {
    await run("INSERT OR IGNORE INTO review_likes (log_id, user_id) VALUES (?, ?)", logId, me.id);
    await notify(author, me.id, "like", logId);
  } else {
    await unnotify(author, me.id, "like", logId);
  }
  refresh();
}

export async function addComment(logId: number, _prev: FormState, form: FormData): Promise<FormState> {
  const me = await currentUser();
  if (!me) return { error: "Sign in to comment." };
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: "Write something first." };
  if (body.length > 2000) return { error: "Comments are limited to 2,000 characters." };
  const author = await logAuthor(logId);
  if (author === undefined) return { error: "That review no longer exists." };
  if (await blockedEitherWay(me.id, author)) return { error: "You can’t comment on this review." };
  const res = await run("INSERT INTO comments (log_id, user_id, body) VALUES (?, ?, ?)", logId, me.id, body);
  await notify(author, me.id, "comment", logId, res.lastInsertRowid);
  refresh();
  return {};
}

export async function toggleFollow(userId: number) {
  const me = await requireUser();
  if (me.id === userId || (await blockedEitherWay(me.id, userId))) return;
  const res = await run("DELETE FROM follows WHERE follower_id = ? AND followee_id = ?", me.id, userId);
  if (res.changes === 0) {
    await run("INSERT OR IGNORE INTO follows (follower_id, followee_id) VALUES (?, ?)", me.id, userId);
    await notify(userId, me.id, "follow");
  } else {
    await unnotify(userId, me.id, "follow");
  }
  refresh();
}

/* ---------- Notifications ---------- */

/**
 * Tell a member someone followed them, liked their review or commented on it. Silent when it's
 * their own action, or when either member has blocked the other or the recipient muted the actor.
 */
async function notify(recipient: number, actor: number, type: "follow" | "like" | "comment", logId?: number, commentId?: number) {
  if (recipient === actor) return;
  const silenced = await get(
    `SELECT 1 AS x FROM hidden_pairs WHERE viewer_id = ? AND hidden_id = ?`,
    recipient, actor,
  );
  if (silenced) return;
  await run(
    "INSERT INTO notifications (user_id, actor_id, type, log_id, comment_id) VALUES (?, ?, ?, ?, ?)",
    recipient, actor, type, logId ?? null, commentId ?? null,
  );
}

/** Undoing a follow or like removes its notification if it hasn't been seen yet. */
async function unnotify(recipient: number, actor: number, type: "follow" | "like", logId?: number) {
  await run(
    `DELETE FROM notifications WHERE user_id = ? AND actor_id = ? AND type = ? AND read_at IS NULL
       AND (log_id IS ? OR log_id = ?)`,
    recipient, actor, type, logId ?? null, logId ?? null,
  );
}

export async function markNotificationsRead() {
  const me = await currentUser();
  if (!me) return;
  const res = await run("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL", me.id);
  if (res.changes > 0) refresh();
}

/* ---------- Queue, favorites and lists ---------- */

export async function toggleQueue(albumId: string) {
  const me = await requireUser();
  if (!(await ensureAlbumQuick(albumId))) return;
  const res = await run("DELETE FROM queue WHERE user_id = ? AND album_id = ?", me.id, albumId);
  if (res.changes === 0) await run("INSERT OR IGNORE INTO queue (user_id, album_id) VALUES (?, ?)", me.id, albumId);
  refresh();
}

export async function togglePin(albumId: string): Promise<{ error?: string }> {
  const me = await requireUser();
  const existing = await get<{ position: number }>("SELECT position FROM favorites WHERE user_id = ? AND album_id = ?", me.id, albumId);
  if (existing) {
    await run("DELETE FROM favorites WHERE user_id = ? AND album_id = ?", me.id, albumId);
  } else {
    const taken = new Set((await all<{ position: number }>("SELECT position FROM favorites WHERE user_id = ?", me.id)).map((r) => r.position));
    const free = [1, 2, 3, 4, 5].find((p) => !taken.has(p));
    if (!free) return { error: "Your Top 5 is full. Unpin one from your profile first." };
    if (!(await ensureAlbumQuick(albumId))) return { error: "We couldn't find that album." };
    await run("INSERT INTO favorites (user_id, position, album_id) VALUES (?, ?, ?)", me.id, free, albumId);
  }
  refresh();
  return {};
}

export async function createList(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await currentUser();
  if (!me) return { error: "Sign in to make lists." };
  const title = String(form.get("title") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();
  const ranked = form.get("ranked") === "on" ? 1 : 0;
  const albumId = String(form.get("album") ?? "");
  if (!title) return { error: "Give your list a name." };
  if (title.length > 100) return { error: "Keep the name under 100 characters." };
  const res = await run(
    "INSERT INTO lists (user_id, title, description, ranked) VALUES (?, ?, ?, ?)",
    me.id, title, description.slice(0, 1000), ranked,
  );
  const listId = Number(res.lastInsertRowid);
  if (albumId && (await ensureAlbumQuick(albumId))) {
    await run("INSERT INTO list_items (list_id, album_id, position) VALUES (?, ?, 1)", listId, albumId);
  }
  redirect(`/list/${listId}`);
}

export async function toggleListItem(listId: number, albumId: string) {
  const me = await requireUser();
  if (!await get("SELECT 1 AS x FROM lists WHERE id = ? AND user_id = ?", listId, me.id)) return;
  if (!(await ensureAlbumQuick(albumId))) return;
  await tx(async () => {
    const res = await run("DELETE FROM list_items WHERE list_id = ? AND album_id = ?", listId, albumId);
    if (res.changes === 0) {
      const next = (await get<{ p: number }>("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM list_items WHERE list_id = ?", listId))!.p;
      await run("INSERT INTO list_items (list_id, album_id, position) VALUES (?, ?, ?)", listId, albumId, next);
    } else {
      // Close the gap so ranks stay 1..n
      await run(
        `UPDATE list_items SET position = (
           SELECT COUNT(*) FROM list_items i2 WHERE i2.list_id = list_items.list_id AND i2.position <= list_items.position
         ) WHERE list_id = ?`,
        listId,
      );
    }
    await run("UPDATE lists SET updated_at = datetime('now') WHERE id = ?", listId);
  });
  refresh();
}

/* ---------- Trust and safety ---------- */

/** Blocking removes follows both ways and hides each member from the other. Toggles. */
export async function toggleBlock(userId: number): Promise<{ blocked: boolean }> {
  const me = await requireUser();
  if (me.id === userId || !await get("SELECT 1 AS x FROM users WHERE id = ?", userId)) return { blocked: false };
  const blocked = await tx(async () => {
    const res = await run("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?", me.id, userId);
    if (res.changes > 0) return false;
    await run("INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)", me.id, userId);
    await run("DELETE FROM follows WHERE (follower_id = ? AND followee_id = ?) OR (follower_id = ? AND followee_id = ?)", me.id, userId, userId, me.id);
    return true;
  });
  refresh();
  return { blocked };
}

/** Muting quietly hides a member's activity from you. They aren't told. Toggles. */
export async function toggleMute(userId: number): Promise<{ muted: boolean }> {
  const me = await requireUser();
  if (me.id === userId || !await get("SELECT 1 AS x FROM users WHERE id = ?", userId)) return { muted: false };
  const res = await run("DELETE FROM mutes WHERE muter_id = ? AND muted_id = ?", me.id, userId);
  if (res.changes === 0) await run("INSERT INTO mutes (muter_id, muted_id) VALUES (?, ?)", me.id, userId);
  refresh();
  return { muted: res.changes === 0 };
}

export async function submitReport(input: {
  targetType: TargetType;
  targetId: number;
  reason: string;
  details: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await currentUser();
  if (!me) return { ok: false, error: "Sign in to report." };
  if (!TARGET_TYPES.includes(input.targetType)) return { ok: false, error: "That can’t be reported." };
  if (!(REPORT_REASONS as readonly string[]).includes(input.reason)) return { ok: false, error: "Pick a reason." };
  const details = input.details.trim().slice(0, 1000);
  if (input.reason === "Something else" && !details) return { ok: false, error: "Tell us a little about what’s wrong." };
  const target = await reportTarget(input.targetType, input.targetId);
  if (!target) return { ok: false, error: "That no longer exists." };
  if (target.author?.id === me.id) return { ok: false, error: "You can’t report your own content." };
  // One open report per member per target; reporting again just keeps the first
  await run(
    `INSERT OR IGNORE INTO reports (reporter_id, target_type, target_id, reason, details) VALUES (?, ?, ?, ?, ?)`,
    me.id, input.targetType, input.targetId, input.reason, details,
  );
  return { ok: true };
}

export type ModAction = "hide" | "suspend" | "dismiss";

/** Resolve every open report on one target. Hiding keeps the content for appeals; suspending signs the author out. */
export async function moderate(targetType: TargetType, targetId: number, action: ModAction) {
  const mod = await requireModerator();
  const target = await reportTarget(targetType, targetId);
  if (!target) return;
  await tx(async () => {
    if (action === "hide") {
      const table = { review: "logs", comment: "comments", list: "lists" }[targetType as "review" | "comment" | "list"];
      if (table) await run(`UPDATE ${table} SET hidden_at = datetime('now') WHERE id = ?`, targetId);
    }
    if (action === "suspend" && target.author) {
      await run("UPDATE users SET suspended_at = datetime('now') WHERE id = ? AND role <> 'moderator'", target.author.id);
      await run("DELETE FROM sessions WHERE user_id = ?", target.author.id);
      await refreshTrust(target.author.id); // a suspended member's ratings leave the public averages
    }
    const resolution = { hide: "Content hidden", suspend: "Member suspended", dismiss: "No violation" }[action];
    await run(
      `UPDATE reports SET status = ?, resolution = ?, resolved_by = ?, resolved_at = datetime('now')
        WHERE status = 'open' AND target_type = ? AND target_id = ?`,
      action === "dismiss" ? "dismissed" : "actioned", resolution, mod.id, targetType, targetId,
    );
  });
  refresh();
}

/** Undo a moderation decision: un-hide the content and lift any suspension of its author. */
export async function restore(targetType: TargetType, targetId: number) {
  await requireModerator();
  const target = await reportTarget(targetType, targetId);
  if (!target) return;
  const table = { review: "logs", comment: "comments", list: "lists" }[targetType as "review" | "comment" | "list"];
  if (table) await run(`UPDATE ${table} SET hidden_at = NULL WHERE id = ?`, targetId);
  if (target.author) {
    await run("UPDATE users SET suspended_at = NULL WHERE id = ?", target.author.id);
    await refreshTrust(target.author.id);
  }
  refresh();
}

/**
 * A moderator's answer to a rating-burst flag: stop counting the newer accounts involved (all
 * their ratings leave the public averages, though they still show on their profiles), or leave it.
 */
export async function resolveRatingFlag(flagId: number, decision: "exclude" | "dismiss") {
  const mod = await requireModerator();
  if (decision === "exclude") {
    for (const id of await flagMembers(flagId)) {
      await run("UPDATE users SET trust_revoked = 1 WHERE id = ? AND role <> 'moderator'", id);
      await refreshTrust(id);
    }
  }
  await run(
    "UPDATE rating_flags SET status = ?, resolved_by = ?, resolved_at = datetime('now') WHERE id = ? AND status = 'open'",
    decision === "exclude" ? "excluded" : "dismissed", mod.id, flagId,
  );
  refresh();
}

/** Undo "stop counting": those accounts count again once they're established. */
export async function undoRatingFlag(flagId: number) {
  const mod = await requireModerator();
  for (const id of await flagMembers(flagId)) {
    await run("UPDATE users SET trust_revoked = 0 WHERE id = ?", id);
    await refreshTrust(id);
  }
  await run("UPDATE rating_flags SET status = 'dismissed', resolved_by = ?, resolved_at = datetime('now') WHERE id = ?", mod.id, flagId);
  refresh();
}

/** Turns "Rate before you peek" on or off. */
export async function setBlindRatings(on: boolean) {
  const me = await requireUser();
  await run("UPDATE users SET blind_ratings = ? WHERE id = ?", on ? 1 : 0, me.id);
  refresh();
}

/* ---------- History imports ---------- */

function cleanItems(raw: unknown): ImportItemInput[] | string {
  if (!Array.isArray(raw)) return "Nothing to import.";
  if (raw.length === 0) return "We didn’t find any albums in that file.";
  const latest = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const items: ImportItemInput[] = [];
  for (const r of raw.slice(0, MAX_IMPORT_ITEMS)) {
    const artist = typeof r?.artist === "string" ? r.artist.trim().slice(0, 300) : "";
    const album = typeof r?.album === "string" ? r.album.trim().slice(0, 300) : "";
    const listenedOn = typeof r?.listenedOn === "string" ? r.listenedOn : "";
    const rating = typeof r?.rating === "number" ? Math.round(r.rating) : null;
    if (!artist || !album || !DATE.test(listenedOn) || listenedOn > latest || listenedOn < "1900-01-01") continue;
    items.push({ artist, album, listenedOn, rating: rating && rating >= 1 && rating <= 10 ? rating : null });
  }
  return items.length ? items : "None of the rows had an artist, an album and a valid date.";
}

/** Starts a Spotify or CSV import. The browser does the file parsing; the server matches and stores. */
export async function importHistory(source: "spotify" | "csv", raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await currentUser();
  if (!me) return { ok: false, error: "Sign in to import your history." };
  if (source !== "spotify" && source !== "csv") return { ok: false, error: "Unknown import type." };
  if (await hasActiveImport(me.id)) return { ok: false, error: "An import is already running. Wait for it to finish first." };
  const items = cleanItems(raw);
  if (typeof items === "string") return { ok: false, error: items };
  const id = await createImport(me.id, source, items);
  void runImport(id);
  refresh();
  return { ok: true };
}

export async function importLastfm(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await currentUser();
  if (!me) return { error: "Sign in to import your history." };
  const username = String(form.get("username") ?? "").trim();
  if (!/^[A-Za-z][A-Za-z0-9_-]{1,14}$/.test(username)) return { error: "That doesn’t look like a Last.fm username." };
  if (await hasActiveImport(me.id)) return { error: "An import is already running. Wait for it to finish first." };
  const items = await lastfmItems(username);
  if ("error" in items) return { error: items.error };
  if (!items.length) return { error: "No albums with three or more recent scrobbles on that account." };
  const id = await createImport(me.id, "lastfm", items);
  void runImport(id);
  refresh();
  return {};
}

/* ---------- Listening sync ---------- */

const LISTEN_USERNAME: Record<ListenService, RegExp> = {
  listenbrainz: /^[A-Za-z0-9_.-]{1,64}$/,
  lastfm: /^[A-Za-z][A-Za-z0-9_-]{1,14}$/,
};

export async function linkListening(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await currentUser();
  if (!me) return { error: "Sign in to link your listening." };
  const service = String(form.get("service") ?? "") as ListenService;
  const username = String(form.get("username") ?? "").trim().replace(/^@/, "");
  if (!(service in LISTEN_USERNAME)) return { error: "Choose ListenBrainz or Last.fm." };
  if (!LISTEN_USERNAME[service].test(username)) {
    return { error: `That doesn’t look like a ${service === "lastfm" ? "Last.fm" : "ListenBrainz"} username.` };
  }
  const problem = await checkAccount(service, username);
  if (problem) return { error: problem };
  await run(
    `INSERT INTO listening_links (user_id, service, username) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET service = excluded.service, username = excluded.username, cursor = 0,
       synced_at = NULL, error = NULL, created_at = datetime('now')`,
    me.id, service, username,
  );
  // A different account's plays aren't this one's
  await run("DELETE FROM album_plays WHERE user_id = ?", me.id);
  after(() => syncListening(me.id, { force: true }));
  refresh();
  return { ok: "Linked. Reading your last two weeks of plays now." };
}

export async function syncListeningNow() {
  const me = await requireUser();
  after(() => syncListening(me.id, { force: true }));
  refresh();
}

export async function unlinkListening() {
  const me = await requireUser();
  await tx(async () => {
    await run("DELETE FROM album_plays WHERE user_id = ?", me.id);
    await run("DELETE FROM listening_links WHERE user_id = ?", me.id);
  });
  refresh();
}

/** "Not now" on a suggestion: hidden until the member starts a new run of listening to it. */
export async function dismissPlay(albumId: string) {
  const me = await requireUser();
  await run("UPDATE album_plays SET dismissed_at = datetime('now') WHERE user_id = ? AND album_id = ?", me.id, albumId);
  refresh();
}
