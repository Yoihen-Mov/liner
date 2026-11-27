import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { get, run } from "./db";

export const SESSION_COOKIE = "liner_session";
const SESSION_DAYS = 30;

export type User = {
  id: number;
  username: string;
  display_name: string;
  bio: string;
  role: "member" | "moderator";
  /** Whether their ratings count toward public averages yet (src/lib/trust-rule.ts). */
  trusted: number;
  /** "Rate before you peek": hide an album's scores and reviews until they've logged it. */
  blind_ratings: number;
};

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, "hex");
  const b = scryptSync(password, salt, 64);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function createSession(userId: number) {
  const id = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await run("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)", id, userId, expires.toISOString());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (id) await run("DELETE FROM sessions WHERE id = ?", id);
  jar.delete(SESSION_COOKIE);
}

/** Signs the member out on every other device, keeping this browser signed in. */
export async function endOtherSessions(userId: number) {
  const id = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  await run("DELETE FROM sessions WHERE user_id = ? AND id != ?", userId, id);
}

/** The email a member resets their password with. Private: only for their own settings page. */
export async function accountEmail(userId: number): Promise<string | null> {
  return (await get<{ email: string | null }>("SELECT email FROM users WHERE id = ?", userId))?.email ?? null;
}

/**
 * The signed-in member, or null. Every page calls this first, so it also marks the point where
 * rendering waits for a real request: pages after it read live data and the clock (relative times).
 * Cached per request, so the layout, tab bar and page share one database lookup.
 */
export const currentUser = cache(async function currentUser(): Promise<User | null> {
  await connection();
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const user = await get<User>(
    `SELECT u.id, u.username, u.display_name, u.bio, u.role, u.trusted, u.blind_ratings
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ? AND u.suspended_at IS NULL`,
    id,
    new Date().toISOString(),
  );
  return user ?? null;
});

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) throw new Error("Sign in to do that.");
  return user;
}

export async function requireModerator(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "moderator") throw new Error("Moderators only.");
  return user;
}
