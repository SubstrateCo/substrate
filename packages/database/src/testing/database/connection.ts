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

// Some foreign keys form cycles: an entity's header names actors, and actors are entities.
// Each such key ends in one nullable
// column. Reset clears those columns first, so the delete order can ignore these keys.
const cycleKeys = getTableConfig(schema.entities).foreignKeys.filter(
  (key) => key.reference().foreignTable === schema.actors,
);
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

// Keep the two baseline organizations and their bindings. Their fixture upsert resets all columns.
const tables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .filter((value) => value !== schema.organization && value !== schema.workspaceSchemas);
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
// Cleanup tests can leave shared actors behind after removing the whole workspace.
const checkedReset = [
  `SELECT public.provision_workspace_tables(o.id, public.workspace_schema_name(o.id))
   FROM public.organization o WHERE NOT EXISTS (
     SELECT FROM public.workspace_schemas w WHERE w.organization_id = o.id
   ) AND EXISTS (SELECT FROM public.entities e WHERE e.organization_id = o.id);`,
  ...clearCycleKeys,
  ...deletes,
].join("\n");
let resetStatements: Promise<string> | undefined;

// Rebuild customized fixtures. Checked resets delete shared rows with their bindings intact;
// fast resets must also clear the projection because they skip the shared triggers.
const resetWorkspaceTables = `
DO $reset$
DECLARE w record;
BEGIN
  FOR w IN SELECT organization_id, schema_name FROM public.workspace_schemas LOOP
    IF w.organization_id NOT IN ('org-a', 'org-b') OR EXISTS (
      SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = w.schema_name AND c.relkind = 'r'
        AND (c.relname NOT IN ('projects', 'tasks', 'entity_keys') OR a.attname ~ '^f_[0-9a-f]{32}$')
    ) THEN
      DELETE FROM public.workspace_schemas WHERE organization_id = w.organization_id;
    ELSIF current_setting('is_superuser') = 'on' THEN
      SET LOCAL session_replication_role = replica;
      EXECUTE format('DELETE FROM %I.tasks', w.schema_name);
      EXECUTE format('DELETE FROM %I.projects', w.schema_name);
      EXECUTE format('DELETE FROM %I.entity_keys', w.schema_name);
      SET LOCAL session_replication_role = origin;
    END IF;
  END LOOP;
END $reset$;`;

/**
 * Resets rows, then runs `then`, a statement without parameters, with foreign keys checked.
 * The statements run as one simple query, which is one implicit transaction.
 */
export const resetTestData = async (then = "") => {
  resetStatements ??=
    testDatabase.$client`SELECT current_setting('is_superuser') = 'on' AS superuser`.then(([row]) =>
      row?.superuser ? fastReset : checkedReset,
    );
  const organizations = then
    ? `DELETE FROM public.organization WHERE id NOT IN (SELECT organization_id FROM public.workspace_schemas);`
    : `DELETE FROM public.organization;`;
  return testDatabase.$client
    .unsafe(`${await resetStatements}\n${resetWorkspaceTables}\n${organizations}\n${then}`)
    .simple();
};
