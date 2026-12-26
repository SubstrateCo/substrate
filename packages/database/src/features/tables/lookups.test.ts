import {
  columnDefinition,
  createTable,
  mutateRows,
  queryRows,
  updateTable,
  type RowValues,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { projectRepository } from "../projects/repository";
import { tablesRepository } from "./repository";
import { beforeEach, expect, test } from "bun:test";
import type { z } from "zod";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId: "alice" });
const repo = (actorEntityId = f.alice) => tablesRepository(context(actorEntityId));
const requestId = () => crypto.randomUUID();
type FieldInput<Definition = z.input<typeof columnDefinition>> = Definition extends { type: string }
  ? Omit<Definition, "id" | "name">
  : never;
const field = (definition: FieldInput) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: "Field", ...definition });
const make = (name: string, columns: unknown[] = []) =>
  repo().create(createTable.parse({ requestId: requestId(), name, columns }));
const add = (tableId: string, values: RowValues = {}, expectedSchemaVersion = 1) =>
  repo().mutate(
    mutateRows.parse({
      requestId: requestId(),
      tableId,
      expectedSchemaVersion,
      mutations: [{ action: "create", values }],
    }),
  );

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({
      organizationId: f.orgA,
      appId: "tables",
      enabled: true,
    })
    .onConflictDoNothing();
});

async function fixture(multiple = true) {
  const amount = field({ type: "number", format: "currency", currency: "USD", decimals: 2 });
  const status = field({
    type: "select",
    options: [{ id: crypto.randomUUID(), name: "Approved" }],
  });
  const target = await make("Invoices", [amount, status]);
  const reference = field({
    type: "record",
    types: ["table_row"],
    targetTableId: target.entityId,
    multiple,
  });
  const lookup = field({
    type: "lookup",
    referenceFieldId: reference.id,
    targetFieldId: amount.id,
  });
  const labels = field({
    type: "lookup",
    referenceFieldId: reference.id,
    targetFieldId: status.id,
  });
  const source = await make("Summary", [reference, lookup, labels]);
  return { amount, status, target, reference, lookup, labels, source };
}

test("lookup cells format values, preserve link order and stay out of writable row storage", async () => {
  const x = await fixture();
  if (x.status.type !== "select") throw new Error("Expected a select field.");
  const first = (
    await add(x.target.entityId, {
      [x.amount.id]: 12.5,
      [x.status.id]: x.status.options[0]!.id,
    })
  ).rows[0]!;
  const second = (await add(x.target.entityId, { [x.amount.id]: 30 })).rows[0]!;
  const row = (
    await add(x.source.entityId, {
      [x.reference.id]: [second.entityId, first.entityId],
    })
  ).rows[0]!;
  expect(row.values[x.lookup.id]).toBe("$30.00, $12.50");
  expect(row.values[x.labels.id]).toBe("Approved");
  expect(await rejection(add(x.source.entityId, { [x.lookup.id]: "forged" }))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(
      repo().mutate(
        mutateRows.parse({
          requestId: requestId(),
          tableId: x.source.entityId,
          expectedSchemaVersion: 1,
          mutations: [
            { action: "update", rowId: row.entityId, expectedVersion: 1, clear: [x.lookup.id] },
          ],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("lookup values refresh from the target without a source row mutation", async () => {
  const x = await fixture(false);
  const target = (await add(x.target.entityId, { [x.amount.id]: 12.5 })).rows[0]!;
  const row = (await add(x.source.entityId, { [x.reference.id]: [target.entityId] })).rows[0]!;
  await repo().mutate(
    mutateRows.parse({
      requestId: requestId(),
      tableId: x.target.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        {
          action: "update",
          rowId: target.entityId,
          expectedVersion: 1,
          set: { [x.amount.id]: 20 },
        },
      ],
    }),
  );
  const refreshed = await repo().getRow(x.source.entityId, row.entityId);
  expect(refreshed.values[x.lookup.id]).toBe("$20.00");
  expect(refreshed.version).toBe(1);
});

test("hidden targets contribute no values; access restoration shows current values", async () => {
  const x = await fixture();
  const target = (await add(x.target.entityId, { [x.amount.id]: 999 })).rows[0]!;
  const row = (await add(x.source.entityId, { [x.reference.id]: [target.entityId] })).rows[0]!;
  await f.forActor(f.alice).permissions.grant({
    entityId: x.source.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const hidden = await repo(f.bob).getRow(x.source.entityId, row.entityId);
  expect(hidden.values[x.lookup.id]).toBeUndefined();
  expect(hidden.values[x.reference.id]).toEqual([
    { entityId: target.entityId, entityType: "table_row", title: null },
  ]);
  await f.forActor(f.alice).permissions.grant({
    entityId: x.target.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await repo(f.bob).getRow(x.source.entityId, row.entityId)).values[x.lookup.id]).toBe(
    "$999.00",
  );
});

test("lookup definitions reject unknown fields, record targets and lookup chains", async () => {
  const x = await fixture();
  for (const targetFieldId of [crypto.randomUUID(), x.reference.id, x.lookup.id]) {
    const reference = field({
      type: "record",
      types: ["table_row"],
      targetTableId: x.source.entityId,
    });
    const lookup = field({ type: "lookup", referenceFieldId: reference.id, targetFieldId });
    expect(await rejection(make("Invalid lookup", [reference, lookup]))).toBeInstanceOf(
      ValidationError,
    );
  }
  const missing = field({
    type: "lookup",
    referenceFieldId: crypto.randomUUID(),
    targetFieldId: x.amount.id,
  });
  expect(await rejection(make("Missing reference", [missing]))).toBeInstanceOf(ValidationError);
});

test("retired scalar fields stop contributing values without deleting retained links", async () => {
  const x = await fixture();
  const target = (await add(x.target.entityId, { [x.amount.id]: 10 })).rows[0]!;
  const row = (await add(x.source.entityId, { [x.reference.id]: [target.entityId] })).rows[0]!;
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: x.target.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...x.amount, retired: true }, x.status],
    }),
  );
  const refreshed = await repo().getRow(x.source.entityId, row.entityId);
  expect(refreshed.values[x.lookup.id]).toBeUndefined();
  expect(refreshed.values[x.reference.id]).toHaveLength(1);
});

test("native record targets resolve fields from their shared object definitions", async () => {
  const project = await projectRepository(context()).create({
    name: "Native project",
    description: "Native description",
  });
  const reference = field({ type: "record", types: ["project"], multiple: false });
  const name = field({ type: "lookup", referenceFieldId: reference.id, targetFieldId: "name" });
  const description = field({
    type: "lookup",
    referenceFieldId: reference.id,
    targetFieldId: "description",
  });
  const source = await make("Native links", [reference, name, description]);
  const row = (await add(source.entityId, { [reference.id]: [project.entityId] })).rows[0]!;
  expect(row.values[name.id]).toBe("Native project");
  expect(row.values[description.id]).toBe("Native description");
  const page = await repo().query(
    queryRows.parse({
      tableId: source.entityId,
      columnIds: [name.id],
    }),
  );
  expect(page.rows[0]!.values[name.id]).toBe("Native project");
  expect(page.rows[0]!.values[reference.id]).toBeUndefined();
});
