import type { VariantCatalog, VariantWrite } from "@substrate/contracts/objects/variants";
import { createTable, updateTable, type MutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { publishVariantCatalog, readVariantMetadata } from "../objects";
import { objectVariantCatalogs, objectVariantRecords } from "../objects/variants/schema";
import { archiveTable } from "./lifecycle";
import { tablesRepository } from "./repository";
import { tableRows } from "./schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function rejects(promise: Promise<unknown>, message?: string) {
  const error = await rejection(promise);
  if (message) expect(error.message).toContain(message);
}

async function purchaseRequests() {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repository = tablesRepository(ctx);
  const title = { id: crypto.randomUUID(), name: "Title", type: "text" as const };
  const amount = { id: crypto.randomUUID(), name: "Amount", type: "number" as const };
  const approvedBy = { id: crypto.randomUUID(), name: "Approved by", type: "text" as const };
  const travelReason = { id: crypto.randomUUID(), name: "Travel reason", type: "text" as const };
  const table = await repository.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Purchase Requests",
      columns: [title, amount, approvedBy, travelReason],
    }),
  );
  const variantId = crypto.randomUUID();
  const travelId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const approved = crypto.randomUUID();
  const canceled = crypto.randomUUID();
  const catalog: VariantCatalog = {
    defaultVariantId: variantId,
    variants: [
      {
        id: variantId,
        name: "Purchase Request",
        fields: [
          { fieldId: title.id, required: true, defaultValue: "Purchase Request" },
          { fieldId: amount.id, required: true, defaultValue: 0 },
          { fieldId: approvedBy.id },
        ],
        lifecycleId,
      },
      {
        id: travelId,
        name: "Travel Request",
        fields: [{ fieldId: travelReason.id, required: true }],
      },
    ],
    lifecycles: [
      {
        id: lifecycleId,
        name: "Approval",
        initialStateId: draft,
        states: [
          { id: draft, name: "Draft", category: "open" },
          {
            id: approved,
            name: "Approved",
            category: "completed",
            requiredFieldIds: [approvedBy.id],
          },
          { id: canceled, name: "Canceled", category: "canceled" },
        ],
        transitions: [
          { from: draft, to: approved, requiredFieldIds: [amount.id] },
          { from: draft, to: canceled },
        ],
      },
    ],
  };
  const scope = { objectKey: "table_row" as const, scopeId: table.entityId };
  await publishVariantCatalog(ctx, scope, 0, catalog);
  const write = (
    mutations: (MutateRows["mutations"][number] & { variant?: VariantWrite })[],
    requestId = crypto.randomUUID(),
  ) =>
    repository.mutate({ tableId: table.entityId, expectedSchemaVersion: 1, requestId, mutations });
  const selection = async (rowId: string) =>
    (await readVariantMetadata(ctx, scope, rowId))!.selection!;
  return {
    ctx,
    repository,
    table,
    title,
    amount,
    approvedBy,
    travelReason,
    scope,
    variantId,
    travelId,
    draft,
    approved,
    canceled,
    catalog,
    write,
    selection,
  };
}

test("configured creates and transitions use bounded catalog and selection work per batch", async () => {
  const p = await purchaseRequests();
  const recorded = recordQueries();
  const repo = tablesRepository(new RepositoryContext(recorded.db, p.ctx.scope));
  const measure = async (mutations: Parameters<typeof p.write>[0]) => {
    recorded.queries.length = 0;
    const { rows } = await repo.mutate({
      tableId: p.table.entityId,
      expectedSchemaVersion: 1,
      requestId: crypto.randomUUID(),
      mutations,
    });
    const statements = recorded.queries.filter((query) =>
      /"object_variant_(catalogs|records)"|"table_columns"/.test(query),
    ).length;
    return { rows, statements };
  };
  const batch = async (size: number) => {
    const created = await measure(
      Array.from({ length: size }, () => ({ action: "create" as const, values: {} })),
    );
    expect(created.rows).toHaveLength(size);
    const changed = await measure(
      created.rows.map(({ entityId }) => ({
        action: "update" as const,
        rowId: entityId,
        expectedVersion: 1,
        set: {},
        clear: [],
        variant: { stateId: p.canceled, expectedRevision: 1, expectedVersion: 1 },
      })),
    );
    expect(changed.rows).toHaveLength(size);
    for (const row of changed.rows) {
      expect(row.version).toBe(2);
      expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.canceled, version: 2 });
    }
    return { create: created.statements, transition: changed.statements };
  };
  const one = await batch(1);
  const eight = await batch(8);
  console.log("TABLE_VARIANT_WORK", { one, eight });
  expect(eight.create).toBeLessThanOrEqual(one.create);
  expect(eight.transition).toBeLessThanOrEqual(one.transition);
  expect(eight.transition).toBeLessThanOrEqual(5);
});

test("Purchase Request defaults pass through mutateRows before row validation and title creation", async () => {
  const p = await purchaseRequests();
  const requestId = crypto.randomUUID();
  const mutations = [{ action: "create" as const, values: {} }];
  const result = await p.write(mutations, requestId);
  const row = result.rows[0]!;
  expect(row).toMatchObject({
    title: "Purchase Request",
    version: 1,
    values: { [p.title.id]: "Purchase Request", [p.amount.id]: 0 },
  });
  expect(await p.selection(row.entityId)).toMatchObject({
    variantId: p.variantId,
    stateId: p.draft,
    revision: 1,
    version: 1,
  });
  expect(await p.write(mutations, requestId)).toEqual(result);
  const audits = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.requestId, requestId));
  expect(audits.filter((audit) => audit.action === "row_created")).toHaveLength(1);
  expect((await p.repository.get(p.table.entityId)).rowCount).toBe(1);
});

test("Table variants guard final merged values, clears, applicability and transitions atomically", async () => {
  const p = await purchaseRequests();
  const row = (await p.write([{ action: "create", values: {} }])).rows[0]!;
  const update = (set = {}, clear: string[] = [], variant?: VariantWrite) =>
    p.write([{ action: "update", rowId: row.entityId, expectedVersion: 1, set, clear, variant }]);
  await rejects(update({}, [p.amount.id]), "required");
  await rejects(update({ [p.travelReason.id]: "Conference" }), "does not apply");
  await rejects(
    update({}, [], { stateId: p.approved, expectedRevision: 1, expectedVersion: 1 }),
    "required",
  );
  await rejects(
    update({}, [], { stateId: p.canceled, expectedRevision: 0, expectedVersion: 1 }),
    "changed",
  );
  await rejects(
    update({}, [], { stateId: p.canceled, expectedRevision: 1, expectedVersion: 0 }),
    "changed",
  );
  const updated = await update({ [p.approvedBy.id]: "Alice" }, [], {
    stateId: p.approved,
    expectedRevision: 1,
    expectedVersion: 1,
  });
  expect(updated.rows[0]).toMatchObject({
    version: 2,
    values: { [p.title.id]: "Purchase Request", [p.amount.id]: 0, [p.approvedBy.id]: "Alice" },
  });
  expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.approved, version: 2 });
  await rejects(
    p.write([
      {
        action: "update",
        rowId: row.entityId,
        expectedVersion: 2,
        set: {},
        clear: [p.approvedBy.id],
      },
    ]),
    "required",
  );
  await rejects(
    p.write([
      {
        action: "update",
        rowId: row.entityId,
        expectedVersion: 2,
        set: {},
        clear: [],
        variant: { stateId: p.draft, expectedRevision: 1, expectedVersion: 2 },
      },
    ]),
    "not allowed",
  );
  expect(await p.repository.getRow(p.table.entityId, row.entityId)).toEqual(updated.rows[0]!);
});

test("variant-only Table transitions use one existing row audit and retain row optimistic concurrency", async () => {
  const p = await purchaseRequests();
  const row = (await p.write([{ action: "create", values: {} }])).rows[0]!;
  const requestId = crypto.randomUUID();
  const mutation = {
    action: "update" as const,
    rowId: row.entityId,
    expectedVersion: 1,
    set: {},
    clear: [],
    variant: { stateId: p.canceled, expectedRevision: 1, expectedVersion: 1 },
  };
  const result = await p.write([mutation], requestId);
  expect(result.rows[0]).toMatchObject({ version: 2, values: row.values });
  expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.canceled, version: 2 });
  const audits = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.requestId, requestId));
  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({ action: "row_updated", relatedEntityId: row.entityId });
  expect(await p.write([mutation], requestId)).toEqual(result);
  await rejects(
    p.write([{ ...mutation, variant: { expectedRevision: 1, expectedVersion: 2 } }]),
    "changed",
  );
  expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.canceled, version: 2 });
});

test("internal create variant selection is validated and included in request identity", async () => {
  const p = await purchaseRequests();
  const requestId = crypto.randomUUID();
  const mutation = {
    action: "create" as const,
    values: { [p.travelReason.id]: "Conference" },
    variant: { variantId: p.travelId, expectedRevision: 1, expectedVersion: 0 },
  };
  const result = await p.write([mutation], requestId);
  expect(result.rows[0]!.values).toEqual({ [p.travelReason.id]: "Conference" });
  expect(await p.selection(result.rows[0]!.entityId)).toMatchObject({
    variantId: p.travelId,
    version: 1,
  });
  expect(await p.write([mutation], requestId)).toEqual(result);
  await rejects(
    p.write(
      [
        {
          ...mutation,
          variant: { ...mutation.variant, variantId: p.variantId },
        },
      ],
      requestId,
    ),
  );
  await rejects(
    p.write([
      {
        action: "create",
        values: {},
        variant: { variantId: p.travelId, expectedRevision: 1, expectedVersion: 0 },
      },
    ]),
    "required",
  );
  await rejects(
    p.write([
      {
        action: "create",
        values: {},
        variant: { variantId: crypto.randomUUID(), expectedRevision: 1, expectedVersion: 0 },
      },
    ]),
    "Unknown variant",
  );
  expect((await p.repository.get(p.table.entityId)).rowCount).toBe(1);
});

test("mutateRows delivers creation and lifecycle receipts once, without waking legacy watchers on scalar no-ops", async () => {
  const p = await purchaseRequests();
  const x = await subscriptionFixture(f);
  const watch = async (stateId: string, expectedRevision = 0) => {
    const subscription = await x.subscribe({
      scope: "record",
      recordId: p.table.entityId,
      groups: ["content"],
      instructions: `Review purchase request state ${stateId}.`,
    });
    await bindObjectFields(p.ctx, subscription.id, {
      definitionId: p.table.entityId,
      expectedRevision,
      fields: [],
      variant: {
        scopeId: p.table.entityId,
        variantId: p.variantId,
        expectedRevision: 1,
        toStateId: stateId,
      },
    });
    return subscription;
  };
  const createdWatch = await watch(p.draft);
  const write = (mutations: Parameters<typeof p.write>[0], requestId: string) =>
    x.run((db) =>
      tablesRepository(new RepositoryContext(db, p.ctx.scope)).mutate({
        tableId: p.table.entityId,
        expectedSchemaVersion: 1,
        mutations,
        requestId,
      }),
    );
  const creationId = crypto.randomUUID();
  const row = (await write([{ action: "create", values: {} }], creationId)).rows[0]!;
  const [creationAudit] = await f.db
    .select()
    .from(entityActivity)
    .where(and(eq(entityActivity.requestId, creationId), eq(entityActivity.action, "row_created")));
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: createdWatch.id, activityIds: [creationAudit!.id] }),
  ]);

  const canceledWatch = await watch(p.canceled, 1);
  await x.subscribe({
    scope: "type",
    recordTypes: ["table"],
    groups: ["content"],
    instructions: "Watch ordinary row content changes.",
  });
  const transitionId = crypto.randomUUID();
  const mutation = {
    action: "update" as const,
    rowId: row.entityId,
    expectedVersion: 1,
    set: { [p.amount.id]: 0 },
    clear: [],
    variant: { stateId: p.canceled, expectedRevision: 1, expectedVersion: 1 },
  };
  await write([mutation], transitionId);
  const [transitionAudit] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.requestId, transitionId));
  const items = await x.items();
  const sources = items.map((item) => item.sourceRef);
  expect(items).toHaveLength(2);
  expect(sources).toContainEqual(
    expect.objectContaining({
      subscriptionId: canceledWatch.id,
      activityIds: [transitionAudit!.id],
    }),
  );
  expect(sources).toEqual([
    expect.objectContaining({ subscriptionId: createdWatch.id }),
    expect.objectContaining({ subscriptionId: canceledWatch.id }),
  ]);
  expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.canceled, version: 2 });
  await write(
    [
      {
        ...mutation,
        expectedVersion: 2,
        variant: { ...mutation.variant, expectedVersion: 2 },
      },
    ],
    crypto.randomUUID(),
  );
  expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.canceled, version: 2 });
  expect(await x.items()).toEqual(items);
  await write(
    [
      {
        action: "update",
        rowId: row.entityId,
        expectedVersion: 3,
        set: { [p.title.id]: "Purchase Request" },
        clear: [],
      },
    ],
    crypto.randomUUID(),
  );
  expect(await p.selection(row.entityId)).toMatchObject({ stateId: p.canceled, version: 2 });
  expect(await x.items()).toEqual(items);
});

test("invalid Table variant batches roll back rows, counts, selections and activity", async () => {
  const p = await purchaseRequests();
  const requestId = crypto.randomUUID();
  await rejects(
    p.write(
      [
        { action: "create", values: {} },
        { action: "create", values: { [p.amount.id]: "invalid" } },
      ],
      requestId,
    ),
  );
  expect((await p.repository.get(p.table.entityId)).rowCount).toBe(0);
  expect(
    await f.db.select().from(tableRows).where(eq(tableRows.tableEntityId, p.table.entityId)),
  ).toEqual([]);
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.scopeId, p.table.entityId)),
  ).toEqual([]);
  expect(
    await f.db.select().from(entityActivity).where(eq(entityActivity.requestId, requestId)),
  ).toEqual([]);
  expect(
    await f.db
      .select()
      .from(entities)
      .where(
        and(eq(entities.accessEntityId, p.table.entityId), eq(entities.entityType, "table_row")),
      ),
  ).toEqual([]);
  const existing = (await p.write([{ action: "create", values: {} }])).rows[0]!;
  const staleRequest = crypto.randomUUID();
  await rejects(
    p.write(
      [
        { action: "create", values: {} },
        {
          action: "update",
          rowId: existing.entityId,
          expectedVersion: 9,
          set: {},
          clear: [],
          variant: { stateId: p.canceled, expectedRevision: 1, expectedVersion: 1 },
        },
      ],
      staleRequest,
    ),
    "changed",
  );
  expect((await p.repository.get(p.table.entityId)).rowCount).toBe(1);
  expect(await p.selection(existing.entityId)).toMatchObject({ stateId: p.draft, version: 1 });
  expect(
    await f.db.select().from(tableRows).where(eq(tableRows.tableEntityId, p.table.entityId)),
  ).toHaveLength(1);
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.scopeId, p.table.entityId)),
  ).toHaveLength(1);
  expect(
    await f.db.select().from(entityActivity).where(eq(entityActivity.requestId, staleRequest)),
  ).toEqual([]);
});

test("Table schema edits cannot invalidate variant field definitions", async () => {
  const p = await purchaseRequests();
  await rejects(
    p.repository.update(
      updateTable.parse({
        requestId: crypto.randomUUID(),
        tableId: p.table.entityId,
        expectedSchemaVersion: 1,
        columns: p.table.columns.map((column) =>
          column.id === p.amount.id ? { id: column.id, name: column.name, type: "text" } : column,
        ),
      }),
    ),
  );
  expect((await p.repository.get(p.table.entityId)).schemaVersion).toBe(1);
  expect((await p.write([{ action: "create", values: {} }])).rows[0]!.values[p.amount.id]).toBe(0);
});

test("Table deletion removes variant selections, including already-tombstoned rows", async () => {
  const p = await purchaseRequests();
  const rows = (
    await p.write(Array.from({ length: 3 }, () => ({ action: "create" as const, values: {} })))
  ).rows;
  await p.write([{ action: "delete", rowId: rows[0]!.entityId, expectedVersion: 1 }]);
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.entityId, rows[0]!.entityId)),
  ).toEqual([]);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, rows[1]!.entityId));
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.scopeId, p.table.entityId)),
  ).toHaveLength(2);
  await archiveTable(p.ctx, p.table.entityId, true);
  await p.repository.delete(p.table.entityId);
  expect(
    await f.db
      .select()
      .from(objectVariantCatalogs)
      .where(eq(objectVariantCatalogs.scopeId, p.table.entityId)),
  ).toEqual([]);
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.scopeId, p.table.entityId)),
  ).toEqual([]);
});
