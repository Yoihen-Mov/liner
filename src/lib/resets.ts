import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { count, get, run } from "./db";

/** How long a reset link works. scripts/reset-link.mjs uses the same window. */
export const RESET_MINUTES = 60;
/** Reset emails per account per hour, so the form can't be used to flood someone's inbox. */
const MAX_PER_HOUR = 3;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A new single-use token for the member. Only its hash is stored. */
export async function createResetToken(userId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await run("DELETE FROM password_resets WHERE expires_at < ?", now.toISOString());
  await run(
    "INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    sha256(token), userId, new Date(now.getTime() + RESET_MINUTES * 60_000).toISOString(), now.toISOString(),
  );
  return token;
}

export async function canSendReset(userId: number): Promise<boolean> {
  const since = new Date(Date.now() - 3_600_000).toISOString();
  return (await count("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > ?", userId, since)) < MAX_PER_HOUR;
}

/** Who a still-valid token belongs to, without using it up. */
export async function resetTarget(token: string): Promise<{ id: number; username: string } | undefined> {
  if (!token) return undefined;
  return get<{ id: number; username: string }>(
    `SELECT u.id, u.username FROM password_resets r JOIN users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.expires_at > ? AND u.suspended_at IS NULL`,
    sha256(token), new Date().toISOString(),
  );
}

/** Uses the token up and returns its member, or undefined if it was invalid, expired or already used. Call inside tx(). */
export async function consumeResetToken(token: string): Promise<number | undefined> {
  if (!token) return undefined;
  const row = await get<{ user_id: number }>(
    "DELETE FROM password_resets WHERE token_hash = ? AND expires_at > ? RETURNING user_id",
    sha256(token), new Date().toISOString(),
  );
  if (!row) return undefined;
  const ok = await get("SELECT 1 AS x FROM users WHERE id = ? AND suspended_at IS NULL", row.user_id);
  return ok ? row.user_id : undefined;
}

/** Cancels every outstanding link for the member, e.g. after their password changes. */
export async function clearResets(userId: number) {
  await run("DELETE FROM password_resets WHERE user_id = ?", userId);
}
