// Makes a one-hour, single-use password reset link for a member, for when email isn't set up
// or doesn't arrive. Check it's really them (e.g. reply from the email they signed up with)
// before sending the link, and send it privately.
// Usage: npm run reset-link -- <username>
// Talks to Turso when TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are set (copy them from the Render
// dashboard), otherwise to the local database (LINER_DB or db/liner.db). The link points at
// SITE_URL, or http://localhost:3000.
import { createClient } from "@libsql/client";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

const RESET_MINUTES = 60; // same as src/lib/resets.ts

const [username] = process.argv.slice(2);
if (!username) {
  console.error("Usage: npm run reset-link -- <username>");
  process.exit(1);
}

let client;
if (process.env.TURSO_DATABASE_URL) {
  client = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
} else {
  const file = process.env.LINER_DB ?? path.resolve(import.meta.dirname, "..", "db", "liner.db");
  if (!existsSync(file)) {
    console.error(`No database at ${file}. Start the app once (or set LINER_DB) first.`);
    process.exit(1);
  }
  client = createClient({ url: `file:${path.relative(process.cwd(), file) || file}`, timeout: 5000 });
}

const name = username.replace(/^@/, "").toLowerCase();
try {
  const { rows } = await client.execute({ sql: "SELECT id, suspended_at FROM users WHERE username = ?", args: [name] });
  const user = rows[0];
  if (!user) throw new Error(`No member called @${name}.`);
  if (user.suspended_at) throw new Error(`@${name} is suspended, so a reset link wouldn't work.`);

  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await client.execute({
    sql: "INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    args: [createHash("sha256").update(token).digest("hex"), user.id, new Date(now.getTime() + RESET_MINUTES * 60_000).toISOString(), now.toISOString()],
  });
  const site = (process.env.SITE_URL ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:3000").replace(/\/$/, "");
  console.log(`Reset link for @${name} (works once, for ${RESET_MINUTES} minutes):\n${site}/reset?token=${token}`);
} catch (e) {
  console.error(/no such table: password_resets/.test(String(e)) ? "This database predates password resets. Open the site once so it updates, then try again." : e.message ?? e);
  process.exitCode = 1;
} finally {
  client.close();
}
