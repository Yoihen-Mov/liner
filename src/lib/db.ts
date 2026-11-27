import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type Client, type InValue, type ResultSet, type Transaction } from "@libsql/client";
import { trustedSql } from "./trust-rule";

// The schema ships with the code; the data lives in Turso in production, or a local file in development
const DB_DIR = path.join(process.cwd(), "db");

/** True when the app talks to a hosted libSQL database (Turso) instead of a local file. */
export const isRemote = () => !!process.env.TURSO_DATABASE_URL;

function open(): Client {
  const url = process.env.TURSO_DATABASE_URL;
  if (url) return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  const file = process.env.LINER_DB ?? path.join(DB_DIR, "liner.db");
  mkdirSync(path.dirname(file), { recursive: true });
  // A relative URL avoids escaping spaces in the absolute path; the busy timeout lets requests queue for the write lock
  const rel = path.relative(process.cwd(), file);
  return createClient({ url: `file:${rel.startsWith("..") || path.isAbsolute(rel) ? file : rel}`, timeout: 5000 });
}

/** Columns added after the first release. CREATE TABLE IF NOT EXISTS won't add them to an existing database. */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["users", "role", "TEXT NOT NULL DEFAULT 'member'"],
  ["users", "suspended_at", "TEXT"],
  ["logs", "hidden_at", "TEXT"],
  ["comments", "hidden_at", "TEXT"],
  ["lists", "hidden_at", "TEXT"],
  ["logs", "imported", "INTEGER NOT NULL DEFAULT 0"],
  ["albums", "genres_fetched_at", "TEXT"],
  ["users", "email", "TEXT"],
  // Plays on ListenBrainz, filled in by the catalog pre-load (src/lib/preload.ts), so search can rank instantly
  ["artists", "listens", "INTEGER NOT NULL DEFAULT 0"],
  ["artists", "preloaded_at", "TEXT"],
  ["albums", "listens", "INTEGER NOT NULL DEFAULT 0"],
  // Whose ratings count toward public averages (src/lib/trust-rule.ts), and each rating's standing
  ["users", "trusted", "INTEGER NOT NULL DEFAULT 0"],
  ["users", "trust_revoked", "INTEGER NOT NULL DEFAULT 0"],
  ["ratings", "counted", "INTEGER NOT NULL DEFAULT 0"],
  ["track_ratings", "counted", "INTEGER NOT NULL DEFAULT 0"],
  // "Rate before you peek": hide an album's scores and reviews until you've logged it
  ["users", "blind_ratings", "INTEGER NOT NULL DEFAULT 0"],
  // Artist photos from Wikimedia Commons, with the credit and licence they must be shown with (src/lib/artist-photos.ts)
  ["artists", "photo_url", "TEXT"],
  ["artists", "photo_page", "TEXT"],
  ["artists", "photo_credit", "TEXT"],
  ["artists", "photo_license", "TEXT"],
  ["artists", "photo_license_url", "TEXT"],
  ["artists", "photo_checked_at", "TEXT"],
];

/** Indexes on added columns, which schema.sql can't create before the columns exist. */
const ADDED_INDEXES = [
  "CREATE INDEX IF NOT EXISTS users_email ON users(email)",
  // The browser's popular-music index reads the most played first and stops, instead of sorting every row
  "CREATE INDEX IF NOT EXISTS albums_listens ON albums(listens)",
  "CREATE INDEX IF NOT EXISTS artists_listens ON artists(listens)",
];

/** One-time data updates, each run once per database and recorded in meta. */
const DATA_MIGRATIONS: { key: string; statements: string[] }[] = [
  {
    // Decide who counts for everyone already here, then mark their ratings to match
    key: "trust_v1",
    statements: [
      `UPDATE users SET trusted = CASE WHEN ${trustedSql("users")} THEN 1 ELSE 0 END`,
      "UPDATE ratings SET counted = (SELECT trusted FROM users u WHERE u.id = ratings.user_id)",
      "UPDATE track_ratings SET counted = (SELECT trusted FROM users u WHERE u.id = track_ratings.user_id)",
    ],
  },
];

async function prepare(db: Client) {
  if (!isRemote()) await db.execute("PRAGMA journal_mode = WAL");
  await db.executeMultiple(readFileSync(path.join(DB_DIR, "schema.sql"), "utf8"));
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const cols = await db.execute(`PRAGMA table_info(${table})`);
    if (!cols.rows.some((c) => c.name === column)) await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
  for (const sql of ADDED_INDEXES) await db.execute(sql);
  for (const m of DATA_MIGRATIONS) {
    const done = await db.execute({ sql: "SELECT 1 FROM meta WHERE key = ?", args: [m.key] });
    if (done.rows.length) continue;
    await db.batch([...m.statements, { sql: "INSERT INTO meta (key, value) VALUES (?, datetime('now'))", args: [m.key] }], "write");
  }
}

declare global {
  // One client and one schema check per server process, kept across dev hot reloads
  var __linerLibsql: { client: Client; ready: Promise<void> } | undefined;
}

/** Opened on first use, so importing this module (or building the app) never touches the database. */
function connect(): Promise<Client> {
  if (!globalThis.__linerLibsql) {
    const client = open();
    const ready = prepare(client).catch((e) => {
      globalThis.__linerLibsql = undefined; // try again on the next request
      throw e;
    });
    globalThis.__linerLibsql = { client, ready };
  }
  const { client, ready } = globalThis.__linerLibsql;
  return ready.then(() => client);
}

/* ---------- Queries ---------- */

type Row = Record<string, unknown>;
export type Param = InValue;

// Inside tx(), every query goes through the open transaction instead of the shared client
const currentTx = new AsyncLocalStorage<Transaction>();

async function execute(sql: string, args: Param[]): Promise<ResultSet> {
  const t = currentTx.getStore();
  if (t) return t.execute({ sql, args });
  return (await connect()).execute({ sql, args });
}

/** libSQL rows are array-like; turn them into plain objects so they can cross into Client Components. */
function objects<T>(rs: ResultSet): T[] {
  return rs.rows.map((r) => {
    const o: Row = {};
    rs.columns.forEach((c, i) => (o[c] = r[i]));
    return o as T;
  });
}

export async function all<T = Row>(sql: string, ...params: Param[]): Promise<T[]> {
  return objects<T>(await execute(sql, params));
}

export async function get<T = Row>(sql: string, ...params: Param[]): Promise<T | undefined> {
  return objects<T>(await execute(sql, params))[0];
}

export async function run(sql: string, ...params: Param[]): Promise<{ changes: number; lastInsertRowid: number }> {
  const rs = await execute(sql, params);
  return { changes: rs.rowsAffected, lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
}

/** For "SELECT COUNT(*) AS n ..." queries. */
export async function count(sql: string, ...params: Param[]): Promise<number> {
  return Number((await get<{ n: number }>(sql, ...params))?.n ?? 0);
}

/** True when the query returns at least one row. */
export async function exists(sql: string, ...params: Param[]): Promise<boolean> {
  return !!(await get(sql, ...params));
}

/** Runs fn in one write transaction. Queries made with all/get/run inside it join the transaction. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  if (currentTx.getStore()) return fn();
  const t = await (await connect()).transaction("write");
  try {
    const out = await currentTx.run(t, fn);
    await t.commit();
    return out;
  } catch (e) {
    await t.rollback().catch(() => undefined);
    throw e;
  } finally {
    t.close();
  }
}
