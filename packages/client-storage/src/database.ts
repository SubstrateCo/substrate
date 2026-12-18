import { sql } from "drizzle-orm";
import type { RemoteCallback, SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { migrate } from "drizzle-orm/sqlite-proxy/migrator";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export type LocalTransaction = Parameters<Parameters<SqliteRemoteDatabase["transaction"]>[0]>[0];

const defaultMigrationsDirectory = fileURLToPath(new URL("../migrations/", import.meta.url));

/** Sees each statement the store runs, including BEGIN and COMMIT. Tests count work with it. */
export type StatementObserver = (query: string) => void;

const maxPreparedStatements = 256;

function nodeConnection(path: string, observe?: StatementObserver) {
  const db = new DatabaseSync(path);
  const statements = new Map<string, StatementSync>();
  const execute: RemoteCallback = async (query, params, method) => {
    observe?.(query);
    let statement = statements.get(query);
    if (statement) {
      statements.delete(query);
      statements.set(query, statement);
    } else {
      if (statements.size >= maxPreparedStatements) {
        const oldest = statements.keys().next().value;
        if (oldest !== undefined) statements.delete(oldest);
      }
      statement = db.prepare(query);
      statement.setReturnArrays(true);
      statements.set(query, statement);
    }
    if (method === "run") {
      statement.run(...params);
      return { rows: [] };
    }
    // SAFETY: Node types rows as objects even after setReturnArrays(true).
    return {
      rows: (method === "get" ? statement.get(...params) : statement.all(...params)) as unknown[],
    };
  };
  return {
    database: drizzle(execute),
    close: () => {
      statements.clear();
      db.close();
    },
  };
}

export async function openLocalDatabase(
  path: string,
  migrationsDirectory = defaultMigrationsDirectory,
  observe?: StatementObserver,
): Promise<{ database: SqliteRemoteDatabase; close: () => void }> {
  let connection: ReturnType<typeof nodeConnection>;
  if (typeof Bun !== "undefined") {
    const database = new (await import("bun:sqlite")).Database(path);
    const execute: RemoteCallback = async (query, params, method) => {
      observe?.(query);
      // Cached queries are finalized on close, releasing Windows file locks.
      const statement = database.query(query);
      if (method === "run") {
        statement.run(...params);
        return { rows: [] };
      }
      const rows = statement.values(...params);
      // The proxy get contract expects one row (or undefined), not a nested array.
      return { rows: method === "get" ? rows[0]! : rows };
    };
    connection = { database: drizzle(execute), close: () => database.close() };
  } else connection = nodeConnection(path, observe);
  const { database, close } = connection;
  try {
    await database.run(sql`PRAGMA journal_mode = WAL`);
    // With WAL, NORMAL stays consistent after a crash; a power failure can lose the last commits.
    await database.run(sql`PRAGMA synchronous = NORMAL`);
    await migrate(
      database,
      async (queries) => {
        await database.transaction(async (tx) => {
          for (const query of queries) await tx.run(sql.raw(query));
        });
      },
      { migrationsFolder: migrationsDirectory },
    );
    return { database, close };
  } catch (error) {
    close();
    throw error;
  }
}

export function serialTransactions(database: SqliteRemoteDatabase) {
  let queue: Promise<unknown> = Promise.resolve();
  return function run<T>(operation: (tx: LocalTransaction) => Promise<T>): Promise<T> {
    const result = queue.then(() => database.transaction(operation));
    queue = result.catch(() => undefined);
    return result;
  };
}
export type RunTransaction = ReturnType<typeof serialTransactions>;
