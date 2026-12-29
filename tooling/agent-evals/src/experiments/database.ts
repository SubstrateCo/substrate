import { constants, Database } from "bun:sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const migrationsFolder = fileURLToPath(new URL("../../migrations/", import.meta.url));
const migrationsTable = "__eval_ledger_migrations";
const migrations = readMigrationFiles({ migrationsFolder });
interface SchemaObject {
  name: string;
  type: string;
  sql: string;
}
const catalogQuery =
  "SELECT name, type, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name";
const expectedCatalogs = new Map<number, SchemaObject[]>();

function expectedCatalog(count: number) {
  const cached = expectedCatalogs.get(count);
  if (cached) return cached;
  const reference = new Database(":memory:");
  try {
    for (const migration of migrations.slice(0, count))
      for (const statement of migration.sql) reference.run(statement);
    const objects = reference.query<SchemaObject, []>(catalogQuery).all();
    expectedCatalogs.set(count, objects);
    return objects;
  } finally {
    reference.close();
  }
}

function validate(db: Database) {
  const objects = db.query<SchemaObject, []>(catalogQuery).all();
  const incompatible = () =>
    new Error(
      "Unversioned, unrelated, or incompatible eval ledger. The existing file was not changed. Use a new ledger path; legacy conversion is not supported.",
    );
  if (objects.length === 0) {
    const application = db.query<{ application_id: number }, []>("PRAGMA application_id").get()!;
    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;
    if (application.application_id !== 0 || version.user_version !== 0) throw incompatible();
    return;
  }
  if (!objects.some(({ name, type }) => name === migrationsTable && type === "table"))
    throw incompatible();
  let applied: { hash: string; created_at: number }[];
  try {
    applied = db
      .query<{ hash: string; created_at: number }, []>(
        `SELECT hash, created_at FROM ${migrationsTable} ORDER BY created_at`,
      )
      .all();
  } catch {
    throw incompatible();
  }
  if (applied.length === 0 || applied.length > migrations.length) throw incompatible();
  const differentHistory = applied.some(
    (entry, index) =>
      entry.hash !== migrations[index]!.hash ||
      entry.created_at !== migrations[index]!.folderMillis,
  );
  if (differentHistory) throw incompatible();
  const actual = objects.filter(({ name }) => name !== migrationsTable);
  const expected = expectedCatalog(applied.length);
  const schemaChanged = actual.some((entry, index) => {
    const known = expected[index];
    return (
      !known || entry.name !== known.name || entry.type !== known.type || entry.sql !== known.sql
    );
  });
  if (actual.length !== expected.length || schemaChanged) throw incompatible();
}

export function openExperimentDatabase(path: string): Database {
  // Refuse existing files using a read-only connection, before any WAL or DDL.
  if (path !== ":memory:" && existsSync(path)) {
    const uri = pathToFileURL(resolve(path));
    const hasWal = existsSync(`${path}-wal`);
    if (hasWal && !existsSync(`${path}-shm`))
      throw new Error(
        "Cannot inspect the eval ledger without changing its files: WAL exists but SHM is missing. Restore the original ledger files before retrying.",
      );
    // A read-only open otherwise creates WAL sidecars for a checkpointed file.
    // Live WALs need SQLite's normal locking and committed WAL visibility.
    if (!hasWal) uri.searchParams.set("immutable", "1");
    const existing = new Database(
      uri.href,
      constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
    );
    try {
      validate(existing);
    } finally {
      existing.close();
    }
  }
  mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new Database(path, { create: true });
  try {
    validate(db);
    db.run(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
    `);
    // Apply Drizzle's generated SQL and journal atomically. Bun's cached queries
    // are finalized on close, including on Windows; the Drizzle Bun migrator
    // instead creates uncached prepared statements that retain file handles.
    db.transaction(() => {
      validate(db);
      db.run(`CREATE TABLE IF NOT EXISTS ${migrationsTable} (
        id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at INTEGER NOT NULL
      )`);
      const applied = db
        .query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${migrationsTable}`)
        .get()!.count;
      for (const migration of migrations.slice(applied)) {
        for (const statement of migration.sql) db.run(statement);
        db.query(`INSERT INTO ${migrationsTable} (hash, created_at) VALUES (?, ?)`).run(
          migration.hash,
          migration.folderMillis,
        );
      }
    }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
