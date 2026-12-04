import { createTable, mutateRows, updateTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { tablesRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("table batch writes bound repeated reads as actor batches grow", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const repository = (db = f.db) =>
    tablesRepository(
      new RepositoryContext(db, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
      }),
    );
  const columns = Array.from({ length: 10 }, (_, index) => ({
    id: crypto.randomUUID(),
    name: `Column ${index}`,
    type: "actor" as const,
    multiple: true,
  }));
  const table = await repository().create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Measured",
      columns,
    }),
  );
  for (const size of [1, 10]) {
    const recorded = recordQueries();
    const measured = repository(recorded.db);
    const created = await measureDatabaseWork(() =>
      measured.mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: Array.from({ length: size }, () => ({
            action: "create",
            values: { [columns[0]!.id]: [f.alice] },
          })),
        }),
      ),
    );
    expect(created.result.rows).toHaveLength(size);
    expect(created.statements).toBeLessThanOrEqual(18 + 6 * size);
    const createQueries = recorded.queries.length;
    recorded.queries.length = 0;
    const updated = await measureDatabaseWork(() =>
      measured.mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: created.result.rows.map((row) => ({
            action: "update",
            rowId: row.entityId,
            expectedVersion: 1,
            set: { [columns[0]!.id]: [f.bob] },
          })),
        }),
      ),
    );
    expect(
      updated.result.rows.every(
        (row) =>
          row.version === 2 &&
          JSON.stringify(row.values[columns[0]!.id]) === JSON.stringify([f.bob]),
      ),
    ).toBe(true);
    expect(updated.statements).toBeLessThanOrEqual(22 + 5 * size);
    expect(
      recorded.queries.filter((query) => /^\s*select/i.test(query)).length,
    ).toBeLessThanOrEqual(15);
    console.log(
      "table mutation work",
      JSON.stringify({
        size,
        createStatements: created.statements,
        createQueries,
        updateStatements: updated.statements,
        updateQueries: recorded.queries.length,
      }),
    );
  }
  const recorded = recordQueries();
  const updated = await measureDatabaseWork(() =>
    repository(recorded.db).update(
      updateTable.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        columns: columns
          .toReversed()
          .map((column) => ({ ...column, name: `${column.name} renamed` })),
      }),
    ),
  );
  expect(updated.result.columns.map((column) => column.id)).toEqual(
    columns.toReversed().map((column) => column.id),
  );
  expect(updated.result.schemaVersion).toBe(2);
  expect(updated.result).toEqual(await repository().get(table.entityId));
  expect(updated.statements).toBeLessThanOrEqual(16);
  expect(
    recorded.queries.filter((query) => query.startsWith('insert into "table_columns"')),
  ).toHaveLength(1);
  console.log(
    "table schema work",
    JSON.stringify({ statements: updated.statements, queries: recorded.queries.length }),
  );
});
