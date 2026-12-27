import { realtimeTaskLimit, type RealtimeHint } from "@substrate/contracts/realtime";
import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { setupDatabase } from "../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";
import type { z } from "zod";

const f = setupDatabase();

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  await f.verifyEmails();
});

/** The aspects of each record hint, by record ID. */
function recordAspects(hints: RealtimeHint[]) {
  const byRecord = new Map<string, string[]>();
  for (const hint of hints)
    if (hint.domain === "records" && hint.entityId)
      byRecord.set(hint.entityId, [...(byRecord.get(hint.entityId) ?? []), ...hint.aspects]);
  return byRecord;
}

test("row writes hint the table's rows, not its detail, and name a row only when its title changes", async () => {
  const name = { id: crypto.randomUUID(), name: "Name", type: "text" as const };
  const notes = { id: crypto.randomUUID(), name: "Notes", type: "text" as const };
  const tables = (await f.forSession("alice")).tables;
  const table = (
    await tables.create(
      createTable.parse({
        requestId: crypto.randomUUID(),
        name: "Leads",
        columns: [name, notes],
        primaryColumnId: name.id,
      }),
    )
  ).result;
  const write = async (mutations: z.input<typeof mutateRows>["mutations"]) =>
    tables.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations,
      }),
    );

  const created = await write([{ action: "create", values: { [name.id]: "Ada" } }]);
  const row = created.result.rows[0]!;
  const onCreate = recordAspects(created.hints);
  expect(new Set(onCreate.get(table.entityId))).toEqual(new Set(["activity", "rows", "count"]));
  expect(onCreate.get(row.entityId)).toEqual(["activity"]);

  const edited = await write([
    { action: "update", rowId: row.entityId, expectedVersion: 1, set: { [notes.id]: "Met" } },
  ]);
  const onEdit = recordAspects(edited.hints);
  expect(new Set(onEdit.get(table.entityId))).toEqual(new Set(["activity", "rows"]));
  expect(onEdit.has(row.entityId)).toBe(false);
  const tableHints = (hints: RealtimeHint[]) =>
    hints.filter((hint) => hint.domain === "records" && hint.entityId === table.entityId);
  expect(tableHints(edited.hints)).toMatchObject([{ rowIds: [row.entityId] }]);
  expect(tableHints(created.hints)).toHaveLength(1);
  expect(tableHints(created.hints)[0]).not.toHaveProperty("rowIds");

  const renamed = await write([
    { action: "update", rowId: row.entityId, expectedVersion: 2, set: { [name.id]: "Grace" } },
  ]);
  expect(recordAspects(renamed.hints).get(row.entityId)).toEqual(["detail"]);

  const deleted = await write([{ action: "delete", rowId: row.entityId, expectedVersion: 3 }]);
  expect(new Set(recordAspects(deleted.hints).get(table.entityId))).toEqual(
    new Set(["activity", "rows", "count"]),
  );
  expect(tableHints(deleted.hints)).toHaveLength(1);
  expect(tableHints(deleted.hints)[0]).not.toHaveProperty("rowIds");
});

test.each([realtimeTaskLimit, realtimeTaskLimit + 1])(
  "a batch of %s updated rows includes row IDs only within the hint limit",
  async (size) => {
    const notes = { id: crypto.randomUUID(), name: "Notes", type: "text" as const };
    const tables = (await f.forSession("alice")).tables;
    const { result: table } = await tables.create(
      createTable.parse({
        requestId: crypto.randomUUID(),
        name: "Hint limits",
        columns: [notes],
        primaryColumnId: null,
      }),
    );
    const { result: created } = await tables.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: Array.from({ length: size }, () => ({ action: "create" })),
      }),
    );
    const updated = await tables.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: created.rows.map((row) => ({
          action: "update",
          rowId: row.entityId,
          expectedVersion: 1,
          set: { [notes.id]: "Changed" },
        })),
      }),
    );
    const hints = updated.hints.filter(
      (hint) => hint.domain === "records" && hint.entityId === table.entityId,
    );
    expect(hints).toHaveLength(1);
    expect(new Set(recordAspects(updated.hints).get(table.entityId))).toEqual(
      new Set(["activity", "rows"]),
    );
    if (size <= realtimeTaskLimit)
      expect(hints[0]).toMatchObject({ rowIds: created.rows.map((row) => row.entityId) });
    else expect(hints[0]).not.toHaveProperty("rowIds");
    expect(updated.result.rows).toHaveLength(size);
    expect(updated.result.rows.every((row) => row.values[notes.id] === "Changed")).toBe(true);
  },
);
