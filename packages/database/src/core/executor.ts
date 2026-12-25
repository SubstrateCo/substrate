import { is } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

// oxlint-disable-next-line deslop/no-pass-through-type-alias -- Stable handle alias so server services do not import drizzle-orm.
export type Database = PostgresJsDatabase;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DatabaseExecutor = Database | Transaction;

export function isInTransaction(db: DatabaseExecutor): boolean {
  return is(db, PgTransaction);
}

/** Participates in an open transaction without creating a redundant savepoint, or starts one. */
export function inTransaction<T>(
  db: DatabaseExecutor,
  work: (tx: DatabaseExecutor) => Promise<T>,
): Promise<T> {
  return is(db, PgTransaction) ? work(db) : db.transaction(work);
}
