// Gives a member the moderator role (or takes it away), so they can open /mod.
// Usage: npm run make-moderator -- <username>           grant
//        npm run make-moderator -- <username> --remove  revoke
// Talks to Turso when TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are set (copy them from the Render
// dashboard), otherwise to the local database (LINER_DB or db/liner.db).
import { createClient } from "@libsql/client";
import { existsSync } from "node:fs";
import path from "node:path";

const [username, flag] = process.argv.slice(2);
if (!username || (flag && flag !== "--remove")) {
  console.error("Usage: npm run make-moderator -- <username> [--remove]");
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

const name = username.replace(/^@/, "");
const role = flag === "--remove" ? "member" : "moderator";
const { rowsAffected } = await client.execute({ sql: "UPDATE users SET role = ? WHERE username = ? COLLATE NOCASE", args: [role, name] });
if (rowsAffected && role === "moderator") {
  // Moderators' ratings count toward public averages straight away (src/lib/trust-rule.ts)
  await client.batch(
    [
      { sql: "UPDATE users SET trusted = 1 WHERE username = ? COLLATE NOCASE AND suspended_at IS NULL", args: [name] },
      { sql: "UPDATE ratings SET counted = 1 WHERE user_id = (SELECT id FROM users WHERE username = ? COLLATE NOCASE AND trusted = 1)", args: [name] },
      { sql: "UPDATE track_ratings SET counted = 1 WHERE user_id = (SELECT id FROM users WHERE username = ? COLLATE NOCASE AND trusted = 1)", args: [name] },
    ],
    "write",
  ).catch(() => undefined); // a database from before trust: the app sets it on next start
}
client.close();
if (!rowsAffected) {
  console.error(`No member called @${name}. They need to sign up first.`);
  process.exit(1);
}
console.log(role === "moderator" ? `@${name} is now a moderator.` : `@${name} is no longer a moderator.`);
