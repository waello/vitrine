/**
 * Node 22 built-in `node:sqlite` (`DatabaseSync`) helper for Drizzle migration
 * verification, schema introspection, and SQLite persistence assertions.
 */

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./ts-loader.mjs";

export const DRIZZLE_DIR = path.join(REPO_ROOT, "drizzle");

/**
 * Opens a `DatabaseSync` instance (in-memory by default) with foreign keys enabled.
 */
export function openSqlite(dbPath = ":memory:") {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  return db;
}

/**
 * Lists all Drizzle `.sql` migration files in lexicographical order.
 */
export function listDrizzleMigrations(drizzleDir = DRIZZLE_DIR) {
  if (!fs.existsSync(drizzleDir)) return [];
  return fs
    .readdirSync(drizzleDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

/**
 * Applies all `drizzle/*.sql` migrations sequentially, splitting on `--> statement-breakpoint`,
 * with `PRAGMA foreign_keys = ON`.
 *
 * @param {DatabaseSync} db
 * @param {string} [drizzleDir]
 * @returns {string[]} applied migration filenames
 */
export function applyDrizzleMigrations(db, drizzleDir = DRIZZLE_DIR) {
  db.exec("PRAGMA foreign_keys = ON;");
  const files = listDrizzleMigrations(drizzleDir);
  for (const file of files) {
    const sql = fs.readFileSync(path.join(drizzleDir, file), "utf8");
    const statements = sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      db.exec(stmt);
    }
  }
  return files;
}

/**
 * Returns column metadata (`PRAGMA table_info`) for a table.
 */
export function getTableColumns(db, tableName) {
  const rows = db.prepare(`PRAGMA table_info("${tableName}")`).all();
  return rows.map((r) => ({
    cid: r.cid,
    name: r.name,
    type: r.type,
    notnull: Boolean(r.notnull),
    defaultValue: r.dflt_value,
    pk: Boolean(r.pk),
  }));
}

/**
 * Returns column name set for a table.
 */
export function getTableColumnNames(db, tableName) {
  return new Set(getTableColumns(db, tableName).map((c) => c.name));
}

/**
 * Lists all user tables in the SQLite database.
 */
export function getTableNames(db) {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  return rows.map((r) => r.name);
}

/**
 * Lists all indexes (optionally filtered to a table).
 */
export function getIndexes(db, tableName) {
  if (tableName) {
    return db
      .prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name")
      .all(tableName);
  }
  return db
    .prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' ORDER BY name")
    .all();
}

/**
 * Lists foreign keys on a table (`PRAGMA foreign_key_list`).
 */
export function getForeignKeys(db, tableName) {
  return db.prepare(`PRAGMA foreign_key_list("${tableName}")`).all();
}

/**
 * Runs `PRAGMA foreign_key_check` and returns any violations (empty array = valid).
 */
export function checkForeignKeyIntegrity(db) {
  return db.prepare("PRAGMA foreign_key_check").all();
}

/**
 * Convenience helper: creates a fresh SQLite DB (in-memory or on-disk) and applies all Drizzle migrations.
 */
export function createMigratedDb(dbPath = ":memory:", drizzleDir = DRIZZLE_DIR) {
  const db = openSqlite(dbPath);
  const applied = applyDrizzleMigrations(db, drizzleDir);
  return { db, applied };
}
