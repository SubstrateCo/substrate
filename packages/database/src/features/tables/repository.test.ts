import {
  createTable,
  mutateRows,
  queryRows,
  updateTable,
  columnDefinition,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError } from "../../errors";
import { setupDatabase } from "../../testing/database";
import { rejection } from "../../testing/rejection";
import { tablesRepository } from "./repository";
import { dataTables, tableActivity } from "./schema";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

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
  const before = await f.db.select().from(tableActivity);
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
  expect(await f.db.select().from(tableActivity)).toHaveLength(before.length);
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

test("concurrent row changes have one winner and concurrent creates respect the row limit", async () => {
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
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).version).toBe(2);
  await f.db
    .update(dataTables)
    .set({ rowCount: 9999 })
    .where(and(eq(dataTables.organizationId, f.orgA), eq(dataTables.entityId, table.entityId)));
  const creates = await Promise.allSettled(
    [1, 2].map(() => repo().mutate(mutations(table.entityId, [{ action: "create" }]))),
  );
  expect(creates.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect((await repo().get(table.entityId)).rowCount).toBe(10000);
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
