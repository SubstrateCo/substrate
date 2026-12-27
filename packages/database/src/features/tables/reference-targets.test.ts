import {
  columnDefinition,
  createTable,
  mutateRows,
  updateTable,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { related } from "../context/records/related";
import { tablesRepository } from "./repository";
import { tableColumns, tableRowReferences } from "./schema";
import { beforeEach, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const repo = () => tablesRepository(ctx());
const requestId = () => crypto.randomUUID();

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
  const make = (name: string, columns: unknown[] = []) =>
    repo().create(createTable.parse({ requestId: requestId(), name, columns }));
  const customers = await make("Customers");
  const orders = await make("Orders");
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Customer",
    type: "record",
    types: ["table_row"],
    targetTableId: customers.entityId,
    multiple,
  });
  if (column.type !== "record") throw new Error("Expected a record field.");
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
  const write = (ids: string[], expectedSchemaVersion = 1, expectedVersion = 1) =>
    repo().mutate(
      mutateRows.parse({
        requestId: requestId(),
        tableId: source.entityId,
        expectedSchemaVersion,
        mutations: [
          { action: "update", rowId: row.entityId, expectedVersion, set: { [column.id]: ids } },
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
  return { customers, orders, source, column, customer, order, row, write, raw };
}

test("an exact target rejects another readable table's row and rolls the write back", async () => {
  const x = await fixture();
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

test("PostgreSQL requires explicit row types on exact table targets", async () => {
  const x = await fixture();
  expect(
    await rejection(
      f.db
        .update(tableColumns)
        .set({ definition: sql`${tableColumns.definition} - 'types'` })
        .where(eq(tableColumns.id, x.column.id)),
    ),
  ).toMatchObject({
    cause: { code: "23514", constraint_name: "table_columns_reference_target_check" },
  });
});

test("PostgreSQL rejects wrong membership, forged bindings and omitted target discriminators", async () => {
  const x = await fixture();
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
});

test("single cardinality cannot be bypassed through raw reference inserts", async () => {
  const x = await fixture(false);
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

test("a populated single-record column can widen without losing its exact relation", async () => {
  const x = await fixture(false);
  await x.write([x.customer.entityId]);
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: x.source.entityId,
      expectedSchemaVersion: 1,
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

test("target changes validate retained references, not just newly submitted values", async () => {
  const x = await fixture();
  await x.write([x.customer.entityId]);
  expect(
    await rejection(
      repo().update(
        updateTable.parse({
          requestId: requestId(),
          tableId: x.source.entityId,
          expectedSchemaVersion: 1,
          columns: [{ ...x.column, targetTableId: x.orders.entityId }],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repo().get(x.source.entityId)).schemaVersion).toBe(1);
  const [field] = await f.db
    .select()
    .from(tableColumns)
    .where(
      and(eq(tableColumns.tableEntityId, x.source.entityId), eq(tableColumns.id, x.column.id)),
    );
  expect(field!.referenceTargetTableId).toBe(x.customers.entityId);
});

test("schema creation requires target view and rejects archived target tables", async () => {
  const x = await fixture();
  expect(
    await rejection(
      tablesRepository(ctx(f.bob)).create(
        createTable.parse({
          requestId: requestId(),
          name: "Hidden target",
          columns: [x.column],
        }),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, x.customers.entityId));
  expect(
    await rejection(
      repo().create(
        createTable.parse({
          requestId: requestId(),
          name: "Archived target",
          columns: [x.column],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("hidden target cells and backlinks reveal no title or inaccessible source", async () => {
  const x = await fixture();
  await x.write([x.customer.entityId]);
  await f.forActor(f.alice).permissions.grant({
    entityId: x.source.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    (await tablesRepository(ctx(f.bob)).getRow(x.source.entityId, x.row.entityId)).values[
      x.column.id
    ],
  ).toEqual([{ entityType: "table_row", entityId: x.customer.entityId, title: null }]);
  const edges = await related(
    ctx(),
    { userId: "alice", organizationId: f.orgA },
    x.customer.entityId,
    { group: "structure" },
  );
  expect(edges.structure!.items).toContainEqual(
    expect.objectContaining({
      relation: "referenced_by_row",
      entityId: x.row.entityId,
    }),
  );
  await f
    .forActor(f.alice)
    .permissions.revoke({ entityId: x.source.entityId, actorEntityId: f.bob });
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

test("retired fields cannot retarget retained links or restore an archived target", async () => {
  const x = await fixture();
  await x.write([x.customer.entityId]);
  const edit = (column: TableColumn, expectedSchemaVersion: number) =>
    repo().update(
      updateTable.parse({
        requestId: requestId(),
        tableId: x.source.entityId,
        expectedSchemaVersion,
        columns: [column],
      }),
    );
  await edit({ ...x.column, retired: true }, 1);
  expect(
    await rejection(
      edit(
        {
          ...x.column,
          retired: true,
          targetTableId: x.orders.entityId,
        },
        2,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, x.customers.entityId));
  expect(await rejection(edit(x.column, 2))).toBeInstanceOf(ValidationError);
  expect((await repo().get(x.source.entityId)).schemaVersion).toBe(2);
  const [stored] = await f.db.select().from(tableRowReferences);
  expect(stored!.referencedTableEntityId).toBe(x.customers.entityId);
});

test("a populated exact field cannot switch to a broad native target", async () => {
  const x = await fixture();
  await x.write([x.customer.entityId]);
  expect(
    await rejection(
      repo().update(
        updateTable.parse({
          requestId: requestId(),
          tableId: x.source.entityId,
          expectedSchemaVersion: 1,
          columns: [{ ...x.column, types: ["project"], targetTableId: undefined }],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repo().get(x.source.entityId)).schemaVersion).toBe(1);
  expect((await repo().getRow(x.source.entityId, x.row.entityId)).values[x.column.id]).toHaveLength(
    1,
  );
});
