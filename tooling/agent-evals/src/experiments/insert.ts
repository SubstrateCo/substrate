import type { Database, SQLQueryBindings } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { SQLiteInsertValue, SQLiteTable } from "drizzle-orm/sqlite-core";

export function insertRow<T extends SQLiteTable>(
  db: Database,
  table: T,
  row: SQLiteInsertValue<T>,
) {
  const query = drizzle(db).insert(table).values(row).toSQL();
  // Bun's cached statements are finalized by close(), including on Windows.
  // SAFETY: Drizzle encodes the typed SQLite column values as SQLite bindings.
  return db.query(query.sql).run(...(query.params as SQLQueryBindings[]));
}
