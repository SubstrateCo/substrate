import {
  columnDefinition,
  createTable,
  mutateRows,
  updateTable,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { related } from "../context/records/related";
import { purgeOrganization } from "../organization-purge/purge";
import { provisionReferenceTarget } from "./reference-definitions";
import { tablesRepository } from "./repository";
import { dataTables, tableColumns, tableRowReferences } from "./schema";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const repo = () => tablesRepository(ctx());
const requestId = () => crypto.randomUUID();

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true })
    .onConflictDoNothing();
});

async function fixture(multiple = true) {
  const make = (name: string, columns: unknown[] = []) =>
    repo().create(createTable.parse({ requestId: requestId(), name, columns }));
  const customers = await make("Customers");
  const orders = await make("Orders");
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Customer",
    type: "record",
    types: ["table_row"],
    multiple,
  });
  const source = await make("Renewals", [column]);
  const add = async (tableId: string) =>
    (
      await repo().mutate(
        mutateRows.parse({
          requestId: requestId(),
          tableId,
          expectedSchemaVersion: 1,
          mutations: [{ action: "create" }],
        }),
      )
    ).rows[0]!;
  const customer = await add(customers.entityId);
  const order = await add(orders.entityId);
  const row = await add(source.entityId);
  const bind = (expectedSchemaVersion = 1, targetTableId = customers.entityId) =>
    provisionReferenceTarget(ctx(), {
      tableId: source.entityId,
      fieldId: column.id,
      targetTableId,
      expectedSchemaVersion,
    });
  const write = (ids: string[], expectedSchemaVersion = 2) =>
    repo().mutate(
      mutateRows.parse({
        requestId: requestId(),
        tableId: source.entityId,
        expectedSchemaVersion,
        mutations: [
          { action: "update", rowId: row.entityId, expectedVersion: 1, set: { [column.id]: ids } },
        ],
      }),
    );
  const raw = (referencedEntityId: string) => ({
    organizationId: f.orgA,
    tableEntityId: source.entityId,
    rowEntityId: row.entityId,
    columnId: column.id,
    referencedEntityId,
    position: 0,
    referenceTargetKey: customers.entityId,
    referencedTableEntityId: customers.entityId,
    referenceMultiple: multiple,
  });
  return { customers, orders, source, column, customer, order, row, bind, write, raw };
}

test("an internal exact target rejects another readable object's row and rolls the edit back", async () => {
  const x = await fixture();
  const binding = await x.bind();
  expect(binding).toMatchObject({
    schemaVersion: 2,
    definition: {
      fieldId: x.column.id,
      cardinality: "many",
      target: { type: "table", tableId: x.customers.entityId },
      inverse: "referenced_by_row",
    },
  });
  expect(await rejection(x.write([x.order.entityId]))).toBeInstanceOf(ValidationError);
  expect((await repo().getRow(x.source.entityId, x.row.entityId)).version).toBe(1);
  expect(await f.db.select().from(tableRowReferences)).toEqual([]);
  const result = await x.write([x.customer.entityId]);
  expect(result.rows[0]!.values[x.column.id]).toEqual([
    { entityType: "table_row", entityId: x.customer.entityId, title: x.customer.title },
  ]);
  const [stored] = await f.db.select().from(tableRowReferences);
  expect(stored).toMatchObject({
    referencedEntityId: x.customer.entityId,
    referencedTableEntityId: x.customers.entityId,
    referenceTargetKey: x.customers.entityId,
  });
});

test("PostgreSQL rejects wrong membership, a forged binding and an omitted target discriminator", async () => {
  const x = await fixture();
  await x.bind();
  expect(
    await rejection(f.db.insert(tableRowReferences).values(x.raw(x.order.entityId))),
  ).toMatchObject({
    cause: { code: "23503", constraint_name: "table_row_references_target_row_fk" },
  });
  expect(
    await rejection(
      f.db.insert(tableRowReferences).values({
        ...x.raw(x.order.entityId),
        referenceTargetKey: x.orders.entityId,
        referencedTableEntityId: x.orders.entityId,
      }),
    ),
  ).toMatchObject({ cause: { code: "23503", constraint_name: "table_row_references_binding_fk" } });
  const {
    referenceTargetKey: _,
    referencedTableEntityId: __,
    ...omitted
  } = x.raw(x.customer.entityId);
  expect(await rejection(f.db.insert(tableRowReferences).values(omitted))).toMatchObject({
    cause: { code: "23503", constraint_name: "table_row_references_binding_fk" },
  });
  expect(
    await rejection(
      f.db.insert(tableRowReferences).values({
        ...x.raw(x.customer.entityId),
        referencedTableEntityId: null,
      }),
    ),
  ).toMatchObject({
    cause: { code: "23514", constraint_name: "table_row_references_target_check" },
  });
  expect(await f.db.select().from(tableRowReferences)).toEqual([]);
  expect(
    await rejection(
      f.db.insert(tableRowReferences).values({
        ...x.raw(x.customer.entityId),
        organizationId: f.orgB,
      }),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
});

test("single cardinality cannot be bypassed through raw reference inserts", async () => {
  const x = await fixture(false);
  await x.bind();
  expect(
    await rejection(
      f.db.insert(tableRowReferences).values({
        ...x.raw(x.customer.entityId),
        position: 1,
      }),
    ),
  ).toMatchObject({
    cause: { code: "23514", constraint_name: "table_row_references_cardinality_check" },
  });
  expect(
    await rejection(
      f.db.insert(tableRowReferences).values({
        ...x.raw(x.customer.entityId),
        referenceMultiple: true,
      }),
    ),
  ).toMatchObject({ cause: { code: "23503", constraint_name: "table_row_references_binding_fk" } });
});

test("a populated single-record column can widen without losing its authoritative relation", async () => {
  const x = await fixture(false);
  await x.bind();
  await x.write([x.customer.entityId]);
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: x.source.entityId,
      expectedSchemaVersion: 2,
      columns: [{ ...x.column, multiple: true }],
    }),
  );
  const [reference] = await f.db.select().from(tableRowReferences);
  expect(reference).toMatchObject({
    referencedEntityId: x.customer.entityId,
    referenceMultiple: true,
    referencedTableEntityId: x.customers.entityId,
  });
});

test("row deletion preserves the exact binding and audit until organization purge removes them", async () => {
  const x = await fixture();
  await x.bind();
  await x.write([x.customer.entityId]);
  await repo().mutate(
    mutateRows.parse({
      requestId: requestId(),
      tableId: x.customers.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "delete", rowId: x.customer.entityId, expectedVersion: 1 }],
    }),
  );
  expect((await repo().getRow(x.source.entityId, x.row.entityId)).values).toEqual({});
  expect(await f.db.select().from(tableRowReferences)).toEqual([
    expect.objectContaining({ referencedEntityId: x.customer.entityId }),
  ]);
  expect(
    await f.db
      .select({ action: entityActivity.action })
      .from(entityActivity)
      .where(
        and(
          eq(entityActivity.organizationId, f.orgA),
          eq(entityActivity.relatedEntityId, x.customer.entityId),
          eq(entityActivity.action, "row_deleted"),
        ),
      ),
  ).toEqual([{ action: "row_deleted" }]);
  const [field] = await f.db
    .select()
    .from(tableColumns)
    .where(
      and(eq(tableColumns.tableEntityId, x.source.entityId), eq(tableColumns.id, x.column.id)),
    );
  expect(field!.referenceTargetTableId).toBe(x.customers.entityId);
  await purgeOrganization(f.db, f.orgA, { batchSize: 2 });
  expect(await f.db.select().from(tableRowReferences)).toEqual([]);
  expect(await f.db.select().from(tableColumns)).toEqual([]);
  expect(
    await f.db
      .select({ entityId: entities.entityId })
      .from(entities)
      .where(eq(entities.organizationId, f.orgA)),
  ).toEqual([]);
  expect(
    await f.db
      .select({ id: entityActivity.id })
      .from(entityActivity)
      .where(eq(entityActivity.organizationId, f.orgA)),
  ).toEqual([]);
});

test("a public schema edit cannot widen or narrow an internally constrained target", async () => {
  const x = await fixture();
  await x.bind();
  await x.write([x.customer.entityId]);
  for (const types of [["project"], ["table_row", "project"]]) {
    expect(
      await rejection(
        repo().update(
          updateTable.parse({
            requestId: requestId(),
            tableId: x.source.entityId,
            expectedSchemaVersion: 2,
            columns: [{ ...x.column, types }],
          }),
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  }
  expect((await repo().get(x.source.entityId)).schemaVersion).toBe(2);
  expect((await repo().getRow(x.source.entityId, x.row.entityId)).values[x.column.id]).toEqual([
    { entityType: "table_row", entityId: x.customer.entityId, title: x.customer.title },
  ]);
});

test("provisioning validates populated references under a guarded definition revision", async () => {
  const x = await fixture();
  await x.write([x.order.entityId], 1);
  expect(await rejection(x.bind())).toBeInstanceOf(ValidationError);
  expect((await repo().get(x.source.entityId)).schemaVersion).toBe(1);
  await x.bind(1, x.orders.entityId);
  expect(await rejection(x.bind(1, x.orders.entityId))).toBeInstanceOf(ConflictError);
  const [stored] = await f.db.select().from(tableRowReferences);
  expect(stored).toMatchObject({
    referenceTargetKey: x.orders.entityId,
    referencedTableEntityId: x.orders.entityId,
  });
  // Native label edits do not replace internal ownership or exact targets.
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: x.source.entityId,
      expectedSchemaVersion: 2,
      columns: [{ ...x.column, name: "Renamed" }],
    }),
  );
  const [field] = await f.db
    .select()
    .from(tableColumns)
    .where(
      and(eq(tableColumns.tableEntityId, x.source.entityId), eq(tableColumns.id, x.column.id)),
    );
  expect(field!.referenceTargetTableId).toBe(x.orders.entityId);
});

test("provisioning rejects archived targets and disabled Tables without changing the schema", async () => {
  const x = await fixture();
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, x.customers.entityId));
  expect(await rejection(x.bind())).toBeInstanceOf(ValidationError);
  expect((await repo().get(x.source.entityId)).schemaVersion).toBe(1);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await rejection(x.bind())).toBeInstanceOf(AppDisabledError);
  const [source] = await f.db
    .select()
    .from(dataTables)
    .where(eq(dataTables.entityId, x.source.entityId));
  expect(source!.schemaVersion).toBe(1);
});

test("broad public table-row references keep their current type-narrowing behavior", async () => {
  const x = await fixture();
  await x.write([x.order.entityId], 1);
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: x.source.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...x.column, types: ["project"] }],
    }),
  );
  expect((await repo().getRow(x.source.entityId, x.row.entityId)).values[x.column.id]).toEqual([
    { entityType: "table_row", entityId: x.order.entityId, title: x.order.title },
  ]);
});

test("provisioning needs source edit and target view; inverse reads need access to both objects", async () => {
  const x = await fixture();
  await f.forActor(f.alice).permissions.grant({
    entityId: x.source.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(
    await rejection(
      provisionReferenceTarget(ctx(f.bob), {
        tableId: x.source.entityId,
        fieldId: x.column.id,
        targetTableId: x.customers.entityId,
        expectedSchemaVersion: 1,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      provisionReferenceTarget(ctx(f.outsider, f.orgB), {
        tableId: x.source.entityId,
        fieldId: x.column.id,
        targetTableId: x.customers.entityId,
        expectedSchemaVersion: 1,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    (await f.db.select().from(dataTables).where(eq(dataTables.entityId, x.source.entityId)))[0]!
      .schemaVersion,
  ).toBe(1);
  await x.bind();
  await x.write([x.customer.entityId]);
  expect(
    (await tablesRepository(ctx(f.bob)).getRow(x.source.entityId, x.row.entityId)).values[
      x.column.id
    ],
  ).toEqual([{ entityType: "table_row", entityId: x.customer.entityId, title: null }]);
  const identity = { userId: "alice", organizationId: f.orgA };
  const edges = await related(ctx(), identity, x.customer.entityId, { group: "structure" });
  expect(edges.structure!.items).toContainEqual(
    expect.objectContaining({
      relation: "referenced_by_row",
      entityId: x.row.entityId,
    }),
  );
  await f.forActor(f.alice).permissions.revoke({
    entityId: x.source.entityId,
    actorEntityId: f.bob,
  });
  await f.forActor(f.alice).permissions.grant({
    entityId: x.customers.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const hidden = await related(
    ctx(f.bob),
    { userId: "bob", organizationId: f.orgA },
    x.customer.entityId,
    { group: "structure" },
  );
  expect(hidden.structure!.items.some((item) => item.entityId === x.row.entityId)).toBe(false);
});
