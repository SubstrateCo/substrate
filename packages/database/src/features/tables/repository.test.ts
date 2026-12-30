import {
  createTable,
  mutateRows,
  queryRows,
  updateTable,
  columnDefinition,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { tablesRepository } from "./repository";
import { tableRows } from "./schema";
import { tableStorage } from "./storage/rows";
import { beforeEach, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const requestId = () => crypto.randomUUID();
const repo = () =>
  tablesRepository(new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }));
const column = (type = "text", extra = {}) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: type, type, ...extra });
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
});
async function setup() {
  const text = column();
  const number = column("number");
  const checkbox = column("checkbox");
  const actor = column("actor", { multiple: true });
  const table = await repo().create(
    createTable.parse({
      requestId: requestId(),
      name: "Tracker",
      columns: [text, number, checkbox, actor],
    }),
  );
  return { table, text, number, checkbox, actor };
}
const mutations = (tableId: string, items: unknown[], expectedSchemaVersion = 1) =>
  mutateRows.parse({ requestId: requestId(), tableId, expectedSchemaVersion, mutations: items });

test("assignee columns list and accept humans but reject agents atomically", async () => {
  const agent = await ownedAgent(f);
  const { table, actor, text } = await setup();
  const candidates = (await repo().availableActors(table.entityId)).map((item) => item.entityId);
  expect(candidates).toContain(f.alice);
  expect(candidates).not.toContain(agent.actorId);
  const { rows } = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [actor.id]: [f.alice], [text.id]: "Original" } },
    ]),
  );
  expect(
    await rejection(
      repo().mutate(
        mutations(table.entityId, [
          { action: "create", values: { [actor.id]: [f.alice] } },
          {
            action: "update",
            rowId: rows[0]!.entityId,
            expectedVersion: 1,
            set: { [actor.id]: [agent.actorId], [text.id]: "Denied" },
          },
        ]),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).values).toEqual({
    [actor.id]: [f.alice],
    [text.id]: "Original",
  });
  expect((await repo().get(table.entityId)).rowCount).toBe(1);
  expect(
    await rejection(
      repo().mutate(
        mutations(table.entityId, [{ action: "create", values: { [actor.id]: [agent.actorId] } }]),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("tables allow zero columns and blank rows without titles; request retries do not duplicate rows", async () => {
  const input = createTable.parse({ requestId: requestId(), name: "No required name column" });
  const table = await repo().create(input);
  expect((await repo().create(input)).entityId).toBe(table.entityId);
  const write = mutations(table.entityId, [{ action: "create" }]);
  const first = await repo().mutate(write);
  expect(first.rows[0]!.values).toEqual({});
  expect((await repo().mutate(write)).rows.map((row) => row.entityId)).toEqual(
    first.rows.map((row) => row.entityId),
  );
  expect((await repo().get(table.entityId)).rowCount).toBe(1);
});

test("row patches preserve omitted cells and reject stale users or agents without overwriting", async () => {
  const { table, text, number } = await setup();
  const created = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: "Original", [number.id]: 0 } },
    ]),
  );
  const row = created.rows[0]!;
  await repo().mutate(
    mutations(table.entityId, [
      { action: "update", rowId: row.entityId, expectedVersion: 1, set: { [text.id]: "Changed" } },
    ]),
  );
  expect(
    await rejection(
      repo().mutate(
        mutations(table.entityId, [
          { action: "update", rowId: row.entityId, expectedVersion: 1, set: { [number.id]: 100 } },
        ]),
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await repo().getRow(table.entityId, row.entityId)).values).toEqual({
    [text.id]: "Changed",
    [number.id]: 0,
  });
  await repo().mutate(
    mutations(table.entityId, [
      { action: "update", rowId: row.entityId, expectedVersion: 2, clear: [text.id] },
    ]),
  );
  expect((await repo().getRow(table.entityId, row.entityId)).values).toEqual({ [number.id]: 0 });
});

test("a conflicting row rolls back the whole batch and its activity", async () => {
  const { table, text } = await setup();
  const { rows } = await repo().mutate(
    mutations(table.entityId, [{ action: "create", values: { [text.id]: "Before" } }]),
  );
  const before = await f.db.select().from(entityActivity);
  expect(
    await rejection(
      repo().mutate(
        mutations(table.entityId, [
          { action: "create", values: { [text.id]: "Must roll back" } },
          {
            action: "update",
            rowId: rows[0]!.entityId,
            expectedVersion: 20,
            set: { [text.id]: "No" },
          },
        ]),
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await repo().query(queryRows.parse({ tableId: table.entityId }))).rows).toHaveLength(1);
  expect((await repo().get(table.entityId)).rowCount).toBe(1);
  expect(await f.db.select().from(entityActivity)).toHaveLength(before.length);
});

test("batch row audits preserve sorted actors, omitted cells, empty assignments and replay", async () => {
  const { table, actor, text, number } = await setup();
  const { rows } = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [actor.id]: [f.alice], [text.id]: "Before", [number.id]: 0 } },
      { action: "create", values: { [actor.id]: [f.bob], [text.id]: "Delete" } },
    ]),
  );
  const row = rows.find((row) => row.values[text.id] === "Before")!;
  const deleted = rows.find((row) => row.values[text.id] === "Delete")!;
  const input = mutations(table.entityId, [
    {
      action: "update",
      rowId: row.entityId,
      expectedVersion: 1,
      set: { [actor.id]: [f.bob, f.alice], [text.id]: " After " },
    },
    { action: "delete", rowId: deleted.entityId, expectedVersion: 1 },
  ]);
  const result = await repo().mutate(input);
  expect(result.rows[0]!.title).toBe("After");
  expect(result.rows[0]!.values).toEqual({
    [actor.id]: [f.alice, f.bob].sort(),
    [text.id]: " After ",
    [number.id]: 0,
  });
  expect(result.deletedRowIds).toEqual([deleted.entityId]);
  expect(await repo().mutate(input)).toEqual(result);
  const audit = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.requestId, input.requestId))
    // Rows have no insertion order: a reset frees heap space that later inserts reuse.
    .orderBy(entityActivity.action);
  expect(audit.map((item) => [item.action, item.changes])).toEqual([
    ["row_deleted", { before: { [actor.id]: [f.bob], [text.id]: "Delete" }, after: null }],
    [
      "row_updated",
      {
        before: { [actor.id]: [f.alice], [text.id]: "Before" },
        after: { [actor.id]: [f.alice, f.bob].sort(), [text.id]: " After " },
      },
    ],
  ]);
  const clear = mutations(table.entityId, [
    {
      action: "update",
      rowId: row.entityId,
      expectedVersion: 2,
      set: { [actor.id]: [] },
      clear: [text.id],
    },
  ]);
  const cleared = await repo().mutate(clear);
  expect(cleared.rows[0]!.values).toEqual({ [number.id]: 0 });
  const [clearedAudit] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.requestId, clear.requestId));
  expect(clearedAudit!.changes).toEqual({
    before: { [actor.id]: [f.alice, f.bob].sort(), [text.id]: " After " },
    after: {},
  });
});

test("mixed batches return created and updated rows in mutation order and audit each row", async () => {
  const { table, text } = await setup();
  const { rows } = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: "Update" } },
      { action: "create", values: { [text.id]: "Delete" } },
    ]),
  );
  const updated = rows.find((row) => row.values[text.id] === "Update")!;
  const deleted = rows.find((row) => row.values[text.id] === "Delete")!;
  const input = mutations(table.entityId, [
    {
      action: "update",
      rowId: updated.entityId,
      expectedVersion: 1,
      set: { [text.id]: "Updated" },
    },
    { action: "create", values: { [text.id]: "First new" } },
    { action: "delete", rowId: deleted.entityId, expectedVersion: 1 },
    { action: "create", values: { [text.id]: "Second new" } },
  ]);
  const result = await repo().mutate(input);
  expect(result.rows.map((row) => row.values[text.id])).toEqual([
    "Updated",
    "First new",
    "Second new",
  ]);
  expect(result.rows[0]!.entityId).toBe(updated.entityId);
  expect(result.deletedRowIds).toEqual([deleted.entityId]);
  const audits = await f.db
    .select({
      action: entityActivity.action,
      rowId: entityActivity.relatedEntityId,
      changes: entityActivity.changes,
    })
    .from(entityActivity)
    .where(eq(entityActivity.requestId, input.requestId))
    .orderBy(entityActivity.action, entityActivity.relatedEntityId);
  expect(audits).toHaveLength(4);
  expect(audits).toContainEqual({
    action: "row_updated",
    rowId: updated.entityId,
    changes: { before: { [text.id]: "Update" }, after: { [text.id]: "Updated" } },
  });
  expect(audits).toContainEqual({
    action: "row_deleted",
    rowId: deleted.entityId,
    changes: { before: { [text.id]: "Delete" }, after: null },
  });
  for (const row of result.rows.slice(1)) {
    expect(audits).toContainEqual({
      action: "row_created",
      rowId: row.entityId,
      changes: { before: null, after: row.values },
    });
    expect(
      await f.db
        .select({ action: entityActivity.action })
        .from(entityActivity)
        .where(eq(entityActivity.entityId, row.entityId)),
    ).toEqual([{ action: "created" }]);
  }
});

test("batch target reads reject missing, deleted, foreign-table and inaccessible rows atomically", async () => {
  const { table, text } = await setup();
  const other = await setup();
  const otherRows = await repo().mutate(mutations(other.table.entityId, [{ action: "create" }]));
  const { rows } = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: "Keep" } },
      { action: "create" },
    ]),
  );
  await repo().mutate(
    mutations(table.entityId, [{ action: "delete", rowId: rows[1]!.entityId, expectedVersion: 1 }]),
  );
  for (const rowId of [crypto.randomUUID(), rows[1]!.entityId, otherRows.rows[0]!.entityId]) {
    for (const action of ["update", "delete"]) {
      expect(
        await rejection(
          repo().mutate(
            mutations(table.entityId, [
              {
                action: "update",
                rowId: rows[0]!.entityId,
                expectedVersion: 1,
                set: { [text.id]: "Rollback" },
              },
              { action, rowId, expectedVersion: 1 },
            ]),
          ),
        ),
      ).toBeInstanceOf(AccessDeniedError);
    }
  }
  const bob = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
  );
  expect(
    await rejection(
      bob.mutate(
        mutations(table.entityId, [
          { action: "update", rowId: rows[0]!.entityId, expectedVersion: 1 },
        ]),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).values[text.id]).toBe("Keep");
});

test("filtering and ordered cursors handle ties, empty values, zero, false and projection", async () => {
  const { table, text, number, checkbox } = await setup();
  await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: "Keep A", [number.id]: 0, [checkbox.id]: false } },
      { action: "create", values: { [text.id]: "Keep B", [number.id]: 0, [checkbox.id]: true } },
      { action: "create", values: { [text.id]: "Keep C", [number.id]: 2 } },
      { action: "create", values: { [text.id]: "Keep D" } },
      { action: "create", values: { [text.id]: "Skip", [number.id]: 1 } },
    ]),
  );
  const input = queryRows.parse({
    tableId: table.entityId,
    limit: 1,
    filters: [{ fieldId: text.id, operator: "contains", value: "Keep" }],
    sort: { fieldId: number.id, direction: "asc" },
    columnIds: [number.id],
  });
  const seen: string[] = [];
  let cursor: string | undefined;
  const values = [];
  do {
    const page = await repo().query({ ...input, cursor });
    seen.push(...page.rows.map((row) => row.entityId));
    values.push(...page.rows.map((row) => row.values[number.id] ?? null));
    expect(page.rows.every((row) => Object.keys(row.values).every((id) => id === number.id))).toBe(
      true,
    );
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(new Set(seen).size).toBe(4);
  expect(values).toEqual([0, 0, 2, null]);
  const falseRows = await repo().query(
    queryRows.parse({
      tableId: table.entityId,
      filters: [{ fieldId: checkbox.id, operator: "eq", value: false }],
    }),
  );
  expect(falseRows.rows).toHaveLength(1);
  expect(falseRows.rows[0]!.values[checkbox.id]).toBe(false);
  const first = await repo().query(input);
  expect(
    (await rejection(repo().query({ ...input, filters: [], cursor: first.nextCursor! }))).message,
  ).toContain("Restart pagination");
});

test("actor cells enforce organization boundaries and are filterable structural assignments", async () => {
  const { table, actor } = await setup();
  await repo().mutate(
    mutations(table.entityId, [{ action: "create", values: { [actor.id]: [f.bob] } }]),
  );
  expect(
    (
      await rejection(
        repo().mutate(
          mutations(table.entityId, [{ action: "create", values: { [actor.id]: [f.outsider] } }]),
        ),
      )
    ).message,
  ).toContain("unavailable");
  const page = await repo().query(
    queryRows.parse({
      tableId: table.entityId,
      filters: [{ fieldId: actor.id, operator: "any_of", value: [f.bob] }],
    }),
  );
  expect(page.rows).toHaveLength(1);
  expect(page.rows[0]!.values[actor.id]).toEqual([f.bob]);
  const storage = tableStorage(f.orgA, table.entityId);
  expect(
    await f.db
      .select({ values: storage.values(table.columns) })
      .from(tableRows)
      .innerJoin(storage.table, storage.on(tableRows.entityId))
      .where(eq(tableRows.entityId, page.rows[0]!.entityId)),
  ).toEqual([{ values: {} }]);
});

test("table schema versions guard every row write and column IDs are table scoped", async () => {
  const { table, text } = await setup();
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      columns: [
        { ...text, name: "Renamed" },
        ...table.columns.filter((column) => column.id !== text.id),
      ],
    }),
  );
  expect(
    await rejection(repo().mutate(mutations(table.entityId, [{ action: "create" }]))),
  ).toBeInstanceOf(ConflictError);
  expect(
    (
      await rejection(
        repo().mutate(
          mutations(
            table.entityId,
            [{ action: "create", values: { [crypto.randomUUID()]: "Unknown" } }],
            2,
          ),
        ),
      )
    ).message,
  ).toContain("not in this table");
  expect(
    (
      await rejection(
        repo().query(
          queryRows.parse({
            tableId: table.entityId,
            sort: { fieldId: crypto.randomUUID(), direction: "asc" },
          }),
        ),
      )
    ).message,
  ).toContain("not in this table");
  expect((await repo().get(table.entityId)).rowCount).toBe(0);
});

test("only an owner deletes a table, and it goes with its rows", async () => {
  const { table, text } = await setup();
  const { rows } = await repo().mutate(
    mutations(table.entityId, [{ action: "create", values: { [text.id]: "Kept until deleted" } }]),
  );
  const bob = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
  );
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: table.entityId, actorEntityId: f.bob, level: "edit" });
  expect(await rejection(repo().delete(table.entityId))).toMatchObject({
    message: "Archive the table first.",
  });
  await f.forActor(f.alice).tables.archive(table.entityId, true);
  expect(await rejection(bob.delete(table.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await bob.get(table.entityId)).rowCount).toBe(1);
  await repo().delete(table.entityId);
  for (const reader of [repo(), bob]) {
    expect(await reader.list()).toEqual([]);
    expect(await rejection(reader.get(table.entityId))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(reader.row(rows[0]!.entityId))).toBeInstanceOf(AccessDeniedError);
  }
});

test("editors change rows but only owners change the table schema", async () => {
  const { table, text } = await setup();
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: table.entityId, actorEntityId: f.bob, level: "edit" });
  const bob = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
  );
  const input = updateTable.parse({
    requestId: requestId(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    name: "Owner only",
  });
  expect(await rejection(bob.update(input))).toBeInstanceOf(AccessDeniedError);
  expect((await repo().get(table.entityId)).schemaVersion).toBe(1);
  const changed = await repo().update(input);
  expect(changed.name).toBe("Owner only");
  expect(await repo().update(input)).toEqual(changed);
  const rows = await bob.mutate(
    mutations(table.entityId, [{ action: "create", values: { [text.id]: "Editable" } }], 2),
  );
  expect(rows.rows[0]!.values[text.id]).toBe("Editable");
});

test("batched column reads do not expose schemas of private tables", async () => {
  const { table } = await setup();
  const bob = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
  );
  expect((await bob.columnsOfTables([table.entityId])).get(table.entityId)).toEqual([]);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: table.entityId, actorEntityId: f.bob, level: "view" });
  expect((await bob.columnsOfTables([table.entityId])).get(table.entityId)).toEqual(table.columns);
});

test("retirement preserves stored cells and blocks row writes until restored", async () => {
  const { table, text, number } = await setup();
  const { rows } = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: "Keep", [number.id]: 42 } },
    ]),
  );
  const updated = await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      columns: table.columns.map((column) =>
        column.id === number.id ? { ...column, retired: true } : column,
      ),
    }),
  );
  for (const patch of [{ set: { [number.id]: 99 } }, { clear: [number.id] }])
    expect(
      await rejection(
        repo().mutate(
          mutations(
            table.entityId,
            [{ action: "update", rowId: rows[0]!.entityId, expectedVersion: 1, ...patch }],
            updated.schemaVersion,
          ),
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).values[number.id]).toBe(42);
  expect(
    await rejection(
      repo().update(
        updateTable.parse({
          requestId: requestId(),
          tableId: table.entityId,
          expectedSchemaVersion: updated.schemaVersion,
          columns: table.columns.filter((column) => column.id !== number.id),
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("views and rows inherit table permissions; revoked request replays do not leak records", async () => {
  const { table } = await setup();
  const bob = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
  );
  expect(await bob.list()).toEqual([]);
  expect(await rejection(bob.get(table.entityId))).toBeInstanceOf(AccessDeniedError);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: table.entityId, actorEntityId: f.bob, level: "view" });
  expect((await bob.get(table.entityId)).entityId).toBe(table.entityId);
  expect(
    await rejection(bob.mutate(mutations(table.entityId, [{ action: "create" }]))),
  ).toBeInstanceOf(AccessDeniedError);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: table.entityId, actorEntityId: f.bob, level: "edit" });
  const write = mutations(table.entityId, [{ action: "create" }]);
  const result = await bob.mutate(write);
  expect((await bob.getRow(table.entityId, result.rows[0]!.entityId)).values).toEqual({});
  await f.forActor(f.alice).permissions.revoke({ entityId: table.entityId, actorEntityId: f.bob });
  expect(await rejection(bob.mutate(write))).toBeInstanceOf(AccessDeniedError);
});

test("both row loaders preserve mismatch denial, archived reads and inherited access", async () => {
  const { table } = await setup();
  const other = await repo().create(createTable.parse({ requestId: requestId(), name: "Other" }));
  const { rows } = await repo().mutate(mutations(table.entityId, [{ action: "create" }]));
  const id = rows[0]!.entityId;
  const bob = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
  );
  const outsider = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgB, actorEntityId: f.outsider }),
  );
  const read = (reader: ReturnType<typeof repo>) => [
    () => reader.row(id),
    () => reader.getRow(table.entityId, id),
  ];
  expect(await rejection(repo().getRow(other.entityId, id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo().getRow(crypto.randomUUID(), id))).toBeInstanceOf(AccessDeniedError);
  for (const reader of [bob, outsider])
    for (const load of read(reader))
      expect(await rejection(load())).toBeInstanceOf(AccessDeniedError);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: table.entityId, actorEntityId: f.bob, level: "view" });
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, table.entityId));
  for (const load of read(bob))
    expect(await load()).toMatchObject({ entityId: id, title: "Untitled row", values: {} });
  await f.forActor(f.alice).permissions.revoke({ entityId: table.entityId, actorEntityId: f.bob });
  for (const load of read(bob)) expect(await rejection(load())).toBeInstanceOf(AccessDeniedError);
  await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, id));
  for (const load of read(repo()))
    expect(await rejection(load())).toBeInstanceOf(AccessDeniedError);
});

test("count-neutral edits check the schema without rewriting the table metadata", async () => {
  const { table, text } = await setup();
  const id = table.entityId;
  const { rows } = await repo().mutate(mutations(id, [{ action: "create" }]));
  const metadata = async () => {
    const [row] = await f.db.execute(sql`
      SELECT xmin::text AS version, row_count FROM data_tables
      WHERE organization_id = ${f.orgA} AND entity_id = ${id}
    `);
    return row;
  };
  const before = await metadata();
  const edits = [
    { action: "update", rowId: rows[0]!.entityId, expectedVersion: 1, set: { [text.id]: "New" } },
  ];
  expect(await rejection(repo().mutate(mutations(id, edits, 2)))).toBeInstanceOf(ConflictError);
  const changed = await repo().mutate(mutations(id, edits));
  expect(changed.rows[0]).toMatchObject({ title: "New", version: 2 });
  await repo().mutate(
    mutations(id, [
      { action: "delete", rowId: rows[0]!.entityId, expectedVersion: 2 },
      { action: "create", values: { [text.id]: "Replacement" } },
    ]),
  );
  const page = await repo().query(queryRows.parse({ tableId: id }));
  expect(page.rows.map((row) => row.title)).toEqual(["Replacement"]);
  expect(await metadata()).toEqual(before);
});

test("concurrent row changes have one winner and concurrent creates keep exact counts", async () => {
  const { table, text } = await setup();
  const { rows } = await repo().mutate(mutations(table.entityId, [{ action: "create" }]));
  const changes = await Promise.allSettled(
    ["User", "Agent"].map((value) =>
      repo().mutate(
        mutations(table.entityId, [
          {
            action: "update",
            rowId: rows[0]!.entityId,
            expectedVersion: 1,
            set: { [text.id]: value },
          },
        ]),
      ),
    ),
  );
  expect(changes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  for (const result of changes)
    if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).version).toBe(2);
  const inputs = [1, 2].map(() => mutations(table.entityId, [{ action: "create" }]));
  const concurrent = await Promise.allSettled(inputs.map((input) => repo().mutate(input)));
  const committed = concurrent.filter((result) => result.status === "fulfilled");
  expect(committed.length).toBeGreaterThan(0);
  for (const result of concurrent)
    if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
  expect((await repo().get(table.entityId)).rowCount).toBe(1 + committed.length);
  expect((await repo().query(queryRows.parse({ tableId: table.entityId }))).rows).toHaveLength(
    1 + committed.length,
  );
  // A failed container claim is retryable; a committed request must replay without creating again.
  const creates = [];
  for (const input of inputs) creates.push(await repo().mutate(input));
  expect(new Set(creates.flatMap((result) => result.rows.map((row) => row.entityId))).size).toBe(2);
  expect((await repo().get(table.entityId)).rowCount).toBe(3);
  expect((await repo().query(queryRows.parse({ tableId: table.entityId }))).rows).toHaveLength(3);
});

test("all scalar sort cursors round-trip dates, booleans, option names, long text and empty values", async () => {
  const text = column("text");
  const datetime = column("datetime");
  const date = column("date");
  const checkbox = column("checkbox");
  const first = { id: crypto.randomUUID(), name: "Alpha" };
  const second = { id: crypto.randomUUID(), name: "Zulu" };
  const select = column("select", { options: [first, second] });
  const actor = column("actor");
  const columns = [text, datetime, date, checkbox, select, actor];
  const table = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Cursor types", columns }),
  );
  await repo().mutate(
    mutations(table.entityId, [
      {
        action: "create",
        values: {
          [text.id]: '"'.repeat(5000),
          [datetime.id]: "2026-12-01T09:00:00+02:00",
          [date.id]: "2026-12-01",
          [checkbox.id]: false,
          [select.id]: first.id,
          [actor.id]: [f.alice],
        },
      },
      {
        action: "create",
        values: {
          [text.id]: "Zulu",
          [datetime.id]: "2026-12-02T09:00:00Z",
          [date.id]: "2026-12-02",
          [checkbox.id]: true,
          [select.id]: second.id,
          [actor.id]: [f.bob],
        },
      },
      { action: "create", values: { [text.id]: "" } },
    ]),
  );
  for (const field of columns) {
    for (const direction of ["asc", "desc"] as const) {
      const seen = new Set<string>();
      let cursor: string | undefined;
      let last;
      do {
        const page = await repo().query(
          queryRows.parse({
            tableId: table.entityId,
            sort: { fieldId: field.id, direction },
            cursor,
            limit: 1,
          }),
        );
        for (const row of page.rows) {
          expect(seen.has(row.entityId)).toBe(false);
          seen.add(row.entityId);
          last = row;
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(seen.size).toBe(3);
      expect(last?.values[field.id] ?? "").toBe("");
    }
  }
});

const titleOf = async (entityId: string) =>
  (
    await f.db
      .select({ title: entities.title })
      .from(entities)
      .where(eq(entities.entityId, entityId))
  )[0]!.title;

test("the first text column titles rows; creating, setting and clearing it rewrites the title", async () => {
  const { table, text, number } = await setup();
  expect(table.primaryColumnId).toBe(text.id);
  const { rows } = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: `  ${"x".repeat(600)}  `, [number.id]: 1 } },
    ]),
  );
  const row = rows[0]!;
  expect(await titleOf(row.entityId)).toBe("x".repeat(500));
  await repo().mutate(
    mutations(table.entityId, [
      { action: "update", rowId: row.entityId, expectedVersion: 1, set: { [text.id]: " Launch " } },
    ]),
  );
  expect(await titleOf(row.entityId)).toBe("Launch");
  expect((await repo().getRow(table.entityId, row.entityId)).title).toBe("Launch");
  const oldUpdatedAt = new Date("2000-01-01T00:00:00.000Z");
  await f.db
    .update(entities)
    .set({ updatedAt: oldUpdatedAt })
    .where(eq(entities.entityId, row.entityId));
  await repo().mutate(
    mutations(table.entityId, [
      { action: "update", rowId: row.entityId, expectedVersion: 2, set: { [number.id]: 2 } },
    ]),
  );
  expect(await titleOf(row.entityId)).toBe("Launch");
  const [touched] = await f.db
    .select({ updatedAt: entities.updatedAt })
    .from(entities)
    .where(eq(entities.entityId, row.entityId));
  expect(touched!.updatedAt.getTime()).toBeGreaterThan(oldUpdatedAt.getTime());
  await repo().mutate(
    mutations(table.entityId, [
      { action: "update", rowId: row.entityId, expectedVersion: 3, clear: [text.id] },
    ]),
  );
  expect(await titleOf(row.entityId)).toBe("");
  expect((await repo().getRow(table.entityId, row.entityId)).title).toBe("Untitled row");
});

test("changing the primary column or its option names retitles every row", async () => {
  const ready = { id: crypto.randomUUID(), name: "Ready" };
  const text = column();
  const status = column("select", { options: [ready] });
  const table = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Titles", columns: [status, text] }),
  );
  expect(table.primaryColumnId).toBe(text.id);
  const created = await repo().mutate(
    mutations(table.entityId, [
      { action: "create", values: { [text.id]: "First", [status.id]: ready.id } },
      { action: "create", values: { [text.id]: "Second" } },
    ]),
  );
  const rows = ["First", "Second"].map((name) =>
    created.rows.find((row) => row.values[text.id] === name)!,
  );
  const update = (
    version: number,
    fields: { columns?: TableColumn[]; primaryColumnId?: string | null },
  ) =>
    repo().update(
      updateTable.parse({
        requestId: requestId(),
        tableId: table.entityId,
        expectedSchemaVersion: version,
        ...fields,
      }),
    );
  expect((await update(1, { primaryColumnId: status.id })).primaryColumnId).toBe(status.id);
  expect(await Promise.all(rows.map((row) => titleOf(row.entityId)))).toEqual(["Ready", ""]);
  await update(2, {
    columns: [
      columnDefinition.parse({ ...status, options: [{ ...ready, name: "Shipped" }] }),
      text,
    ],
  });
  expect(await Promise.all(rows.map((row) => titleOf(row.entityId)))).toEqual(["Shipped", ""]);
  await update(3, { primaryColumnId: null });
  expect(await Promise.all(rows.map((row) => titleOf(row.entityId)))).toEqual(["", ""]);
});

test("only a column of the table that can title rows becomes the primary column", async () => {
  const { table, text, checkbox } = await setup();
  const { rows } = await repo().mutate(
    mutations(table.entityId, [{ action: "create", values: { [text.id]: "Keep" } }]),
  );
  const other = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Other", columns: [column()] }),
  );
  for (const primaryColumnId of [checkbox.id, other.primaryColumnId, crypto.randomUUID()])
    expect(
      await rejection(
        repo().update(
          updateTable.parse({
            requestId: requestId(),
            tableId: table.entityId,
            expectedSchemaVersion: 1,
            primaryColumnId,
          }),
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  expect((await repo().get(table.entityId)).primaryColumnId).toBe(text.id);
  expect(await titleOf(rows[0]!.entityId)).toBe("Keep");
  expect(
    await rejection(
      repo().create(
        createTable.parse({
          requestId: requestId(),
          name: "Bad",
          columns: [checkbox],
          primaryColumnId: checkbox.id,
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});
