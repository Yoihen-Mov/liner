// Gives a member the moderator role (or takes it away), so they can open /mod.
// Usage: npm run make-moderator -- <username>           grant
//        npm run make-moderator -- <username> --remove  revoke
// Uses LINER_DB when set (on Render: the persistent disk), otherwise db/liner.db.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";

const [username, flag] = process.argv.slice(2);
if (!username || (flag && flag !== "--remove")) {
  console.error("Usage: npm run make-moderator -- <username> [--remove]");
  process.exit(1);
}

const dbFile = process.env.LINER_DB ?? path.resolve(import.meta.dirname, "..", "db", "liner.db");
if (!existsSync(dbFile)) {
  console.error(`No database at ${dbFile}. Start the app once (or set LINER_DB) first.`);
  process.exit(1);
}

const db = new DatabaseSync(dbFile);
db.exec("PRAGMA busy_timeout = 5000;");
const role = flag === "--remove" ? "member" : "moderator";
const { changes } = db.prepare("UPDATE users SET role = ? WHERE username = ? COLLATE NOCASE").run(role, username.replace(/^@/, ""));
if (!changes) {
  console.error(`No member called @${username.replace(/^@/, "")}. They need to sign up first.`);
  process.exit(1);
}
console.log(role === "moderator" ? `@${username} is now a moderator.` : `@${username} is no longer a moderator.`);
