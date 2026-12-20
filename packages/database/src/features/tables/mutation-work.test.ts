import {
  createTable,
  mutateRows,
  queryRows,
  updateTable,
  type MutateRows,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { recordFixtures } from "../../testing/records";
import { entityActivity } from "../activity/schema";
import { tablesRepository } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("row audits and mutation results share one post-write reference hydration", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repository = tablesRepository(ctx);
  const project = await recordFixtures.project(ctx);
  const name = { id: crypto.randomUUID(), name: "Name", type: "text" as const };
  const owner = { id: crypto.randomUUID(), name: "Owner", type: "actor", multiple: true };
  const reference = {
    id: crypto.randomUUID(),
    name: "Project",
    type: "record",
    types: ["project"],
  };
  const table = await repository.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Audited references",
      columns: [name, owner, reference],
    }),
  );
  for (const size of [1, 10]) {
    const created = await repository.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: Array.from({ length: size }, () => ({
          action: "create",
          values: {
            [name.id]: "Before",
            [owner.id]: [f.alice],
            [reference.id]: [project.entityId],
          },
        })),
      }),
    );
    const recorded = recordQueries();
    const input = mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: created.rows.map((row) => ({
        action: "update",
        rowId: row.entityId,
        expectedVersion: 1,
        set: { [name.id]: "After", [owner.id]: [f.bob, f.alice] },
      })),
    });
    const result = await tablesRepository(new RepositoryContext(recorded.db, ctx.scope)).mutate(
      input,
    );
    expect(result.rows.map((row) => row.entityId)).toEqual(created.rows.map((row) => row.entityId));
    for (const row of result.rows) {
      expect(row).toMatchObject({
        title: "After",
        version: 2,
        values: {
          [name.id]: "After",
          [owner.id]: [f.alice, f.bob].sort(),
          [reference.id]: [
            { entityId: project.entityId, entityType: "project", title: project.title },
          ],
        },
      });
    }
    const audits = await f.db
      .select({ changes: entityActivity.changes })
      .from(entityActivity)
      .where(eq(entityActivity.requestId, input.requestId));
    expect(audits).toHaveLength(size);
    for (const audit of audits)
      expect(audit.changes).toEqual({
        before: { [name.id]: "Before", [owner.id]: [f.alice] },
        after: { [name.id]: "After", [owner.id]: [f.alice, f.bob].sort() },
      });
    // Read references before and after the write, not again for the response.
    expect(
      recorded.queries.filter(
        (query) => /^\s*select/i.test(query) && /from "table_row_references"/.test(query),
      ),
    ).toHaveLength(2);
    expect(await repository.mutate(input)).toEqual(result);
  }
});

test("table batch writes run the same statements for 1 row and for 10 rows", async () => {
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
    // Each kind of write covers every row in one statement: 53 statements for 10 rows before.
    expect(created.statements).toBeLessThanOrEqual(17);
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
    // 67 statements for 10 rows before.
    expect(updated.statements).toBeLessThanOrEqual(22);
    expect(
      recorded.queries.filter((query) => /^\s*select/i.test(query)).length,
    ).toBeLessThanOrEqual(15);
    const updateQueries = recorded.queries.length;
    const deleted = await measureDatabaseWork(() =>
      measured.mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: updated.result.rows.map((row) => ({
            action: "delete",
            rowId: row.entityId,
            expectedVersion: 2,
          })),
        }),
      ),
    );
    expect(deleted.result.deletedRowIds.toSorted()).toEqual(
      updated.result.rows.map((row) => row.entityId).toSorted(),
    );
    expect(
      await measured.query(queryRows.parse({ tableId: table.entityId })).then((page) => page.rows),
    ).toEqual([]);
    expect(deleted.statements).toBeLessThanOrEqual(19);
    console.log(
      "table mutation work",
      JSON.stringify({
        size,
        createStatements: created.statements,
        createQueries,
        updateStatements: updated.statements,
        updateQueries,
        deleteStatements: deleted.statements,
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
  expect(updated.statements).toBeLessThanOrEqual(13);
  expect(
    recorded.queries.filter((query) => query.startsWith('insert into "table_columns"')),
  ).toHaveLength(1);
  console.log(
    "table schema work",
    JSON.stringify({ statements: updated.statements, queries: recorded.queries.length }),
  );
});

test("a row update audits only the cells it changed", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const repository = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const columns = Array.from({ length: 10 }, (_, index) => ({
    id: crypto.randomUUID(),
    name: `Notes ${index}`,
    type: "text" as const,
  }));
  const table = await repository.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Audited", columns }),
  );
  const long = (letter: string) => letter.repeat(1000);
  const write = (mutation: MutateRows["mutations"][number]) =>
    repository.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: [mutation],
      }),
    );
  const [row] = (
    await write({
      action: "create",
      values: Object.fromEntries(columns.map((column) => [column.id, long("a")])),
    })
  ).rows;
  const [first, second, third] = columns;
  await write({
    action: "update",
    rowId: row!.entityId,
    expectedVersion: 1,
    set: { [first!.id]: long("b"), [second!.id]: long("a") },
    clear: [third!.id],
  });
  const [audit] = await f.db
    .select({ changes: entityActivity.changes })
    .from(entityActivity)
    .where(eq(entityActivity.action, "row_updated"));
  // The second cell was set to its own value; the third was cleared.
  expect(audit!.changes).toEqual({
    before: { [first!.id]: long("a"), [third!.id]: long("a") },
    after: { [first!.id]: long("b") },
  });
  // Two changed cells instead of two copies of ten.
  expect(Buffer.byteLength(JSON.stringify(audit!.changes))).toBeLessThan(4000);
});

test("an assignee check reads only the chosen people, not the whole workspace", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const recorded = recordQueries();
  const repository = tablesRepository(
    new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const owner = { id: crypto.randomUUID(), name: "Owner", type: "actor" as const, multiple: true };
  const table = await repository.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Owners", columns: [owner] }),
  );
  const write = (actorEntityId: string) =>
    repository.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: [{ action: "create", values: { [owner.id]: [actorEntityId] } }],
      }),
    );
  recorded.queries.length = 0;
  recorded.parameters.length = 0;
  const { rows } = await write(f.alice);
  expect(rows[0]!.values[owner.id]).toEqual([f.alice]);
  const index = recorded.queries.findIndex((query) => /from "actors"/.test(query));
  const plan = await explainAnalyze(recorded.queries[index]!, recorded.parameters[index]!);
  // The workspace has Alice and Bob; only Alice is read. Before, every person was.
  expect(plan["Actual Rows"]).toBe(1);
  expect(
    await write(crypto.randomUUID()).then(
      () => null,
      (error: Error) => error.name,
    ),
  ).toBe("ValidationError");
});
