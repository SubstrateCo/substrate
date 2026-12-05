import { createDatabase } from "../../client";
import { RepositoryEffects, effectExecutor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import * as schema from "../../schema";
import { testDatabaseURL } from "./environment";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

class DiscardedEffects extends RepositoryEffects {
  override hint() {}
  override mail() {}
}

export function discardEffects<T extends DatabaseExecutor>(db: T) {
  // SAFETY: the effect executor forwards every property of the database it wraps.
  return effectExecutor(db, new DiscardedEffects()) as T;
}

const connection = createDatabase({ connectionString: testDatabaseURL().href, maxConnections: 4 });
export const testDatabase = discardEffects(connection.db);
export const closeTestDatabase = () => connection.db.$client.end({ timeout: 5 });

// Some foreign keys form cycles: an entity's header names actors, and actors are entities; a table
// names its primary column, and columns belong to tables. Each such key ends in one nullable
// column. Reset clears those columns first, so the delete order can ignore these keys.
const cycleKeys = [
  ...getTableConfig(schema.entities).foreignKeys.filter(
    (key) => key.reference().foreignTable === schema.actors,
  ),
  ...getTableConfig(schema.dataTables).foreignKeys.filter(
    (key) => key.reference().foreignTable === schema.tableColumns,
  ),
];
const clearCycleKeys = cycleKeys.map(
  (key) =>
    `UPDATE "${getTableConfig(key.table).name}" SET "${key.reference().columns.at(-1)!.name}" = NULL;`,
);
const cycleKeyNames = new Set(cycleKeys.map((key) => key.getName()));
// Deleting children before their parents satisfies every foreign key. On small tables this is much
// faster than TRUNCATE, which replaces the files of every table and index.
function childrenFirst(tables: PgTable[]) {
  const parents = new Map(
    tables.map((table) => [
      table,
      new Set(
        getTableConfig(table)
          .foreignKeys.filter((key) => !cycleKeyNames.has(key.getName()))
          .map((key) => key.reference().foreignTable)
          .filter((parent) => parent !== table),
      ),
    ]),
  );
  const ordered: PgTable[] = [];
  const left = new Set(tables);
  while (left.size) {
    const ready = [...left].filter(
      (table) => ![...left].some((child) => parents.get(child)!.has(table)),
    );
    if (!ready.length) throw new Error("Test reset cannot order tables with a foreign key cycle.");
    for (const table of ready) {
      ordered.push(table);
      left.delete(table);
    }
  }
  return ordered;
}

const tables = Object.values(schema).filter((value) => is(value, PgTable));
const deletes = childrenFirst(tables).map((table) => {
  const { name, schema: tableSchema } = getTableConfig(table);
  return `DELETE FROM ${tableSchema ? `"${tableSchema}".` : ""}"${name}";`;
});
// Each deleted row fires the foreign-key triggers of its children, which makes a reset after a
// large fixture slow. A superuser can skip those triggers, and with them the cycle keys: every
// table is emptied anyway. Other roles keep the ordered, checked reset.
const fastReset = [
  "SET LOCAL session_replication_role = replica;",
  ...deletes,
  "SET LOCAL session_replication_role = origin;",
].join("\n");
const checkedReset = [...clearCycleKeys, ...deletes].join("\n");
let resetStatements: Promise<string> | undefined;

/**
 * Removes all rows, then runs `then`, a statement without parameters, with foreign keys checked.
 * The statements run as one simple query, which is one implicit transaction.
 */
export const resetTestData = async (then = "") => {
  resetStatements ??=
    testDatabase.$client`SELECT current_setting('is_superuser') = 'on' AS superuser`.then(([row]) =>
      row?.superuser ? fastReset : checkedReset,
    );
  return testDatabase.$client.unsafe(`${await resetStatements}\n${then}`).simple();
};
