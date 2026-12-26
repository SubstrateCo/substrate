import {
  columnDefinition,
  createTable,
  mutateRows,
  queryRows,
  updateTable,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { beforeEach, expect, test } from "bun:test";

const f = setupDatabase();
const uuid = () => crypto.randomUUID();
const repo = () => f.forActor(f.alice).tables;
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
});

async function setup() {
  const amount = columnDefinition.parse({ id: uuid(), name: "Amount", type: "number" });
  const note = columnDefinition.parse({ id: uuid(), name: "Note", type: "text" });
  const rule = {
    id: uuid(),
    name: "Positive",
    filters: [{ fieldId: amount.id, operator: "gt" as const, value: 0 }],
  };
  const action = { id: uuid(), name: "Reset amount", ruleId: rule.id, set: { [amount.id]: 0 } };
  const table = await repo().create(
    createTable.parse({
      requestId: uuid(),
      name: "Guarded actions",
      columns: [amount, note],
      rules: [rule],
      actions: [action],
    }),
  );
  const created = await repo().mutate(
    mutateRows.parse({
      requestId: uuid(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [1, 2, -1].map((value) => ({
        action: "create",
        values: { [amount.id]: value, [note.id]: "Keep" },
      })),
    }),
  );
  return { table, amount, note, rule, action, rows: created.rows };
}

test("named rules filter server pages and action patches reuse versions, replay and permissions", async () => {
  const { table, amount, note, rule, action, rows } = await setup();
  const query = queryRows.parse({ tableId: table.entityId, ruleId: rule.id, limit: 1 });
  const first = await repo().query(query);
  expect(first.rows).toHaveLength(1);
  expect(first.rows[0]!.values[amount.id]).toBeGreaterThan(0);
  expect(first.nextCursor).not.toBeNull();
  const second = await repo().query({ ...query, cursor: first.nextCursor! });
  expect(second.rows).toHaveLength(1);
  expect(second.rows[0]!.entityId).not.toBe(first.rows[0]!.entityId);
  expect(second.nextCursor).toBeNull();
  const write = mutateRows.parse({
    requestId: uuid(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    mutations: [
      { action: "apply", actionId: action.id, rowId: rows[0]!.entityId, expectedVersion: 1 },
    ],
  });
  const changed = await repo().mutate(write);
  expect(changed.rows[0]!.values).toEqual({ [amount.id]: 0, [note.id]: "Keep" });
  expect(changed.rows[0]!.version).toBe(2);
  expect((await repo().mutate(write)).rows[0]!.version).toBe(2);
  expect((await repo().query(query)).rows.map((row) => row.entityId)).toEqual([rows[1]!.entityId]);
  expect(await rejection(repo().mutate({ ...write, requestId: uuid() }))).toBeInstanceOf(
    ConflictError,
  );
  expect(
    await rejection(f.forActor(f.bob).tables.mutate({ ...write, requestId: uuid() })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a failed action guard rolls back all rows and unknown definitions fail without writes", async () => {
  const { table, amount, action, rows } = await setup();
  const write = (actionId: string, rowId = rows[2]!.entityId) =>
    mutateRows.parse({
      requestId: uuid(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        {
          action: "update",
          rowId: rows[0]!.entityId,
          expectedVersion: 1,
          set: { [amount.id]: 100 },
        },
        { action: "apply", actionId, rowId, expectedVersion: 1 },
      ],
    });
  expect(await rejection(repo().mutate(write(action.id)))).toBeInstanceOf(ValidationError);
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).values[amount.id]).toBe(1);
  expect((await repo().getRow(table.entityId, rows[0]!.entityId)).version).toBe(1);
  expect(await rejection(repo().mutate(write(uuid())))).toBeInstanceOf(ValidationError);
  expect(
    await rejection(repo().query(queryRows.parse({ tableId: table.entityId, ruleId: uuid() }))),
  ).toBeInstanceOf(ValidationError);
});

test("schema changes cannot leave invalid rules or action patches", async () => {
  const { table, amount } = await setup();
  const change = updateTable.parse({
    requestId: uuid(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    columns: table.columns.map((column) =>
      column.id === amount.id ? { ...column, retired: true } : column,
    ),
  });
  expect((await rejection(repo().update(change))).message).toContain("active, filterable");
  expect((await repo().get(table.entityId)).schemaVersion).toBe(1);
});
