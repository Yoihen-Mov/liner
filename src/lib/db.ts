import "server-only";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

// The schema ships with the code; the database file can live elsewhere (on Render, the persistent disk)
const DB_DIR = path.join(process.cwd(), "db");
const DB_FILE = process.env.LINER_DB ?? path.join(DB_DIR, "liner.db");

declare global {
  // Reuse one connection across hot reloads in development
  var __linerDb: DatabaseSync | undefined;
}

function open(): DatabaseSync {
  mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  // Set the busy timeout first so concurrent openers (build workers, dev reloads) wait instead of failing
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  return db;
}

/** Columns added after the first release. CREATE TABLE IF NOT EXISTS won't add them to an existing file. */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["users", "role", "TEXT NOT NULL DEFAULT 'member'"],
  ["users", "suspended_at", "TEXT"],
  ["logs", "hidden_at", "TEXT"],
  ["comments", "hidden_at", "TEXT"],
  ["lists", "hidden_at", "TEXT"],
  ["logs", "imported", "INTEGER NOT NULL DEFAULT 0"],
  ["albums", "genres_fetched_at", "TEXT"],
];

function migrate(db: DatabaseSync) {
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

let schemaApplied = false;

/**
 * Opened on first use, so importing this module never touches the file. The schema and column
 * migrations run once per module load, which also picks up schema changes on a dev hot reload.
 */
function conn(): DatabaseSync {
  const db = (globalThis.__linerDb ??= open());
  if (!schemaApplied) {
    db.exec(readFileSync(path.join(DB_DIR, "schema.sql"), "utf8"));
    migrate(db);
    schemaApplied = true;
  }
  return db;
}

type Row = Record<string, unknown>;

/** Rows come back with a null prototype; spread them so they can cross into Client Components. */
export function all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
  return conn().prepare(sql).all(...params).map((r) => ({ ...r }) as T);
}

export function get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
  const r = conn().prepare(sql).get(...params);
  return r ? ({ ...r } as T) : undefined;
}

export function run(sql: string, ...params: SQLInputValue[]) {
  return conn().prepare(sql).run(...params);
}

export function tx<T>(fn: () => T): T {
  const db = conn();
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
