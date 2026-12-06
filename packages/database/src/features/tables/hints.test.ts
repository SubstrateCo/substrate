import type { RealtimeHint } from "@substrate/contracts/realtime";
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
    if (hint.domain === "records")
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
  // A new row changes the rows and the count; its own hint names only its history.
  expect(new Set(onCreate.get(table.entityId))).toEqual(new Set(["activity", "rows", "count"]));
  expect(onCreate.get(row.entityId)).toEqual(["activity"]);

  const edited = await write([
    { action: "update", rowId: row.entityId, expectedVersion: 1, set: { [notes.id]: "Met" } },
  ]);
  const onEdit = recordAspects(edited.hints);
  // Before: the table's detail (with notifications, responsible views and the people list) and
  // the row's detail were refreshed for every cell edit.
  expect(new Set(onEdit.get(table.entityId))).toEqual(new Set(["activity", "rows"]));
  expect(onEdit.has(row.entityId)).toBe(false);
  // One table hint, naming the row whose cells changed, so readers skip pages without it.
  const tableHints = (hints: RealtimeHint[]) =>
    hints.filter((hint) => hint.domain === "records" && hint.entityId === table.entityId);
  expect(tableHints(edited.hints)).toMatchObject([{ rowIds: [row.entityId] }]);
  // A new row moves the pages after it, so a create names no rows.
  expect(tableHints(created.hints)).toHaveLength(1);
  expect(tableHints(created.hints)[0]).not.toHaveProperty("rowIds");

  const renamed = await write([
    { action: "update", rowId: row.entityId, expectedVersion: 2, set: { [name.id]: "Grace" } },
  ]);
  // A new title shows wherever the row is named, so the row's detail is hinted.
  expect(recordAspects(renamed.hints).get(row.entityId)).toEqual(["detail"]);
});
