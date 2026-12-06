import type { RealtimeHint } from "@substrate/contracts/realtime";
import { realtimeKeys } from "@substrate/contracts/realtime";
import {
  createTable,
  mutateRows,
  shareTable,
  updateTable,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { setupDatabase } from "../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

/**
 * The web keeps table reads fresh while realtime is live (`queries/realtime/stale-time.ts`),
 * trusting that every write below hints the table's readers with the aspects its views read. A
 * new write method fails the first test until its hints are checked here and the list grows.
 */
const reads = [
  "availableActors",
  "columnsOfTables",
  "get",
  "getRow",
  "list",
  "query",
  "row",
  "workspaceActors",
];
const hintedWrites = ["create", "delete", "mutate", "share", "update"];

const f = setupDatabase();

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  await f.verifyEmails();
});

/** The aspects each write names for the table. */
function tableAspects(hints: RealtimeHint[], tableId: string) {
  return new Set(
    hints.flatMap((hint) =>
      hint.domain === "records" && hint.entityId === tableId ? hint.aspects : [],
    ),
  );
}

test("every table write is one whose hints are checked", async () => {
  const repository = (await f.forSession("alice")).tables;
  const writes = Object.keys(repository).filter((name) => !reads.includes(name));
  expect(writes.sort()).toEqual(hintedWrites);
});

test("each table write hints the table's readers for the views it changes", async () => {
  const name = { id: crypto.randomUUID(), name: "Name", type: "text" as const };
  const tables = (await f.forSession("alice")).tables;
  const created = await tables.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Leads",
      columns: [name],
      primaryColumnId: name.id,
    }),
  );
  const tableId = created.result.entityId;
  // Created and updated: the list and the detail, whose hint also reads the rows.
  expect(tableAspects(created.hints, tableId)).toContain("detail");
  const updated = await tables.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId,
      expectedSchemaVersion: 1,
      name: "Customers",
    }),
  );
  expect(tableAspects(updated.hints, tableId)).toContain("detail");
  const mutated = await tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId,
      expectedSchemaVersion: 2,
      mutations: [{ action: "create", values: { [name.id]: "Ada" } }],
    }),
  );
  expect(tableAspects(mutated.hints, tableId)).toContain("rows");
  const shared = await tables.share(
    shareTable.parse({
      requestId: crypto.randomUUID(),
      tableId,
      actorEntityId: f.bob,
      level: "view",
    }),
  );
  expect(tableAspects(shared.hints, tableId)).toContain("detail");
  expect(shared.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "access",
  });
  // A deleted table has no readers left to hint by record: each reader hears that access changed.
  const deleted = await tables.delete(tableId);
  for (const actor of [f.alice, f.bob])
    expect(deleted.hints).toContainEqual({
      audience: realtimeKeys.actor(f.orgA, actor),
      domain: "access",
    });
});
