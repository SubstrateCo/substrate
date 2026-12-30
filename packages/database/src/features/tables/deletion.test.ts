import {
  columnDefinition,
  createTable,
  mutateRows,
  shareTable,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { recordCreatedFrom } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import {
  objectExtensionFields,
  objectExtensionReferences,
} from "../../core/objects/extensions/schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { discardEffects } from "../../testing/database/connection";
import { setupDatabase } from "../../testing/database/database";
import { setupPurgeRuntime } from "../../testing/purge-runtime";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { objectsRepository } from "../objects/discovery";
import { provisionExtensionFields } from "../objects/extensions/catalog";
import { patchObjectExtensions, readObjectExtensions } from "../objects/extensions/repository";
import { purgeOrganization } from "../organization-purge/purge";
import { resourceRepository } from "../resources/repository";
import { archiveTable } from "./lifecycle";
import { tablesRepository } from "./repository";
import { dataTables, tableColumns, tableRowActors, tableRowReferences, tableRows } from "./schema";
import { beforeEach, expect, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";

const f = setupDatabase();
const runtime = setupPurgeRuntime();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, {
    organizationId,
    actorEntityId,
    userId: actorEntityId === f.bob ? "bob" : "alice",
  });
const repo = () => tablesRepository(ctx());
const field = (name: string, type: "text" | "actor") => {
  const definition = { id: crypto.randomUUID(), name, type };
  return columnDefinition.parse(definition);
};
const reference = (name: string, targetTableId: string) =>
  columnDefinition.parse({
    id: crypto.randomUUID(),
    name,
    type: "record",
    types: ["table_row"],
    targetTableId,
    multiple: true,
  });
const make = (name: string, columns: unknown[] = [], context = ctx()) =>
  tablesRepository(context).create(
    createTable.parse({ requestId: crypto.randomUUID(), name, columns }),
  );
const mutate = (tableId: string, mutations: unknown[], expectedSchemaVersion = 1) =>
  repo().mutate(
    mutateRows.parse({ requestId: crypto.randomUUID(), tableId, expectedSchemaVersion, mutations }),
  );
const add = async (tableId: string, values = {}) =>
  (await mutate(tableId, [{ action: "create", values }])).rows[0]!;

beforeEach(async () => {
  await f.db.insert(organizationApps).values(
    [f.orgA, f.orgB].map((organizationId) => ({
      organizationId,
      appId: "tables" as const,
      enabled: true,
    })),
  );
});

test("owner teardown removes all domain values, including deleted rows, but keeps identities, grants and history", async () => {
  const text = field("Title", "text");
  const actor = field("Owner", "actor");
  const table = await make("Removed", [text, actor]);
  const live = await add(table.entityId, { [text.id]: "Live", [actor.id]: [f.alice] });
  const deleted = await add(table.entityId, { [text.id]: "Deleted" });
  const derived = await recordFixtures.company(ctx());
  await ctx().transaction((tx) => recordCreatedFrom(tx, derived.entityId, live.entityId));
  const provenance = await f.db.select().from(entityLinks);
  await mutate(table.entityId, [{ action: "delete", rowId: deleted.entityId, expectedVersion: 1 }]);
  expect(
    await f.db.select().from(tableRows).where(eq(tableRows.entityId, deleted.entityId)),
  ).toHaveLength(1);
  const other = await make("Other organization", [], ctx(f.outsider, f.orgB));
  await archiveTable(ctx(), table.entityId, true);
  const history = await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id));
  const grants = await f.db
    .select()
    .from(entityGrants)
    .orderBy(asc(entityGrants.entityId), asc(entityGrants.actorEntityId));

  const owner = tablesRepository(
    new RepositoryContext(discardEffects(runtime().db), {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    }),
  );
  expect(await owner.delete(table.entityId)).toEqual({ tableId: table.entityId });
  expect(await f.db.select().from(dataTables)).toEqual([
    expect.objectContaining({ entityId: other.entityId }),
  ]);
  expect(await f.db.select().from(tableRows)).toEqual([]);
  expect(await f.db.select().from(tableColumns)).toEqual([]);
  expect(await f.db.select().from(tableRowActors)).toEqual([]);
  expect(await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id))).toEqual(history);
  expect(await f.db.select().from(entityLinks)).toEqual(provenance);
  expect(
    await f.db
      .select()
      .from(entityGrants)
      .orderBy(asc(entityGrants.entityId), asc(entityGrants.actorEntityId)),
  ).toEqual(grants);
  const identities = await f.db
    .select()
    .from(entities)
    .where(eq(entities.accessEntityId, table.entityId));
  expect(identities.map((row) => row.entityId).sort()).toEqual(
    [table.entityId, live.entityId, deleted.entityId].sort(),
  );
  expect(identities.every((row) => row.deletedAt !== null)).toBe(true);
  expect(await rejection(repo().get(table.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo().row(live.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo().delete(table.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await tablesRepository(ctx(f.outsider, f.orgB)).get(other.entityId)).name).toBe(
    "Other organization",
  );
});

test("inbound Table and extension cells lose deleted-table targets but retain unrelated exact cells", async () => {
  const target = await make("Target");
  const removed = await add(target.entityId);
  const deleted = await add(target.entityId);
  const keep = await make("Keep");
  const first = await add(keep.entityId);
  const last = await add(keep.entityId);
  const retained = reference("Retained", keep.entityId);
  const exact = reference("Removed", target.entityId);
  const source = await make("Source", [retained, exact]);
  const sourceRow = (
    await mutate(
      source.entityId,
      [
        {
          action: "create",
          values: {
            [retained.id]: [last.entityId, first.entityId],
            [exact.id]: [removed.entityId, deleted.entityId],
          },
        },
      ],
      1,
    )
  ).rows[0]!;
  const company = await recordFixtures.company(ctx());
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [
      retained,
      {
        ...exact,
        reference: {
          target: { type: "table", tableId: target.entityId },
          inverse: "referenced_by_extension",
        },
      },
    ],
  });
  const extension = { objectKey: "company" as const, entityId: company.entityId };
  await patchObjectExtensions(ctx(), {
    ...extension,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: {
      [retained.id]: [last.entityId, first.entityId],
      [exact.id]: [removed.entityId, deleted.entityId],
    },
  });
  await mutate(target.entityId, [
    { action: "delete", rowId: deleted.entityId, expectedVersion: 1 },
  ]);
  expect(
    await f.db
      .select({ id: tableRowReferences.referencedEntityId })
      .from(tableRowReferences)
      .where(eq(tableRowReferences.columnId, exact.id)),
  ).toHaveLength(2);
  expect(
    await f.db
      .select({ id: objectExtensionReferences.referencedEntityId })
      .from(objectExtensionReferences)
      .where(eq(objectExtensionReferences.fieldId, exact.id)),
  ).toHaveLength(2);
  await archiveTable(ctx(), target.entityId, true);
  const history = await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id));
  await repo().delete(target.entityId);

  const kept: [string, string] = [last.entityId, first.entityId];
  const tableRefs = await f.db
    .select()
    .from(tableRowReferences)
    .orderBy(asc(tableRowReferences.position));
  expect(tableRefs.map((row) => [row.columnId, row.referencedEntityId, row.position])).toEqual([
    [retained.id, kept[0], 0],
    [retained.id, kept[1], 1],
  ]);
  const extensionRefs = await f.db
    .select()
    .from(objectExtensionReferences)
    .orderBy(asc(objectExtensionReferences.position));
  expect(extensionRefs.map((row) => [row.fieldId, row.referencedEntityId, row.position])).toEqual([
    [retained.id, kept[0], 0],
    [retained.id, kept[1], 1],
  ]);
  const tableValues = await repo().getRow(source.entityId, sourceRow.entityId);
  expect(tableValues.values[retained.id]).toMatchObject(kept.map((entityId) => ({ entityId })));
  expect(tableValues.values[exact.id]).toBeUndefined();
  expect(tableValues.version).toBe(1);
  const extensionValues = await readObjectExtensions(ctx(), extension);
  expect(extensionValues.values[retained.id]).toMatchObject(kept.map((entityId) => ({ entityId })));
  expect(extensionValues.values[exact.id]).toBeUndefined();
  const [column] = await f.db
    .select()
    .from(tableColumns)
    .where(and(eq(tableColumns.tableEntityId, source.entityId), eq(tableColumns.id, exact.id)));
  expect(column!.referenceTargetTableId).toBe(target.entityId);
  expect(column!.definition).toMatchObject({ targetTableId: target.entityId });
  const [extensionField] = await f.db
    .select()
    .from(objectExtensionFields)
    .where(eq(objectExtensionFields.fieldId, exact.id));
  expect(extensionField!.definition).toMatchObject({
    reference: { target: { type: "table", tableId: target.entityId } },
  });
  const described = await objectsRepository(ctx()).get({
    kind: "table",
    tableId: source.entityId,
  });
  expect(described.fields.find((item) => item.id === exact.id)!.reference!.target).toEqual({
    type: "unavailable",
  });
  const native = await objectsRepository(ctx()).get({ kind: "builtin", key: "company" });
  expect(native.fields.find((item) => item.id === exact.id)!.reference!.target).toEqual({
    type: "unavailable",
  });
  expect(
    await rejection(
      mutate(
        source.entityId,
        [
          {
            action: "update",
            rowId: sourceRow.entityId,
            expectedVersion: 1,
            set: { [exact.id]: kept },
          },
        ],
        1,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      patchObjectExtensions(ctx(), {
        ...extension,
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        set: { [exact.id]: kept },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id))).toEqual(history);
  await purgeOrganization(runtime().db, f.orgA, { batchSize: 2 });
  expect(await f.db.select().from(tableRowReferences)).toEqual([]);
  expect(await f.db.select().from(objectExtensionReferences)).toEqual([]);
  expect(await f.db.select().from(objectExtensionFields)).toEqual([]);
});

test("domain teardown rolls back with the caller transaction", async () => {
  const target = await make("Target");
  const column = reference("Target", target.entityId);
  const row = await add(target.entityId);
  const source = await make("Source", [column]);
  const sourceRow = (
    await mutate(source.entityId, [{ action: "create", values: { [column.id]: [row.entityId] } }])
  ).rows[0]!;
  const company = await recordFixtures.company(ctx());
  const extension = { objectKey: "company" as const, entityId: company.entityId };
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [column],
  });
  await patchObjectExtensions(ctx(), {
    ...extension,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [column.id]: [row.entityId] },
  });
  await archiveTable(ctx(), target.entityId, true);
  const definitions = await f.db.select().from(dataTables).orderBy(asc(dataTables.entityId));
  const columns = await f.db
    .select()
    .from(tableColumns)
    .orderBy(asc(tableColumns.tableEntityId), asc(tableColumns.id));
  const references = await f.db.select().from(tableRowReferences);
  const extensionReferences = await f.db.select().from(objectExtensionReferences);
  const identities = await f.db.select().from(entities).orderBy(asc(entities.entityId));
  const history = await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id));
  const failure = new Error("Abort deletion");
  expect(
    await rejection(
      ctx().transaction(async (tx) => {
        await tablesRepository(tx).delete(target.entityId);
        expect(await tx.db.select().from(tableRowReferences)).toEqual([]);
        expect(await tx.db.select().from(objectExtensionReferences)).toEqual([]);
        throw failure;
      }),
    ),
  ).toBe(failure);
  expect(await f.db.select().from(dataTables).orderBy(asc(dataTables.entityId))).toEqual(
    definitions,
  );
  expect(
    await f.db
      .select()
      .from(tableColumns)
      .orderBy(asc(tableColumns.tableEntityId), asc(tableColumns.id)),
  ).toEqual(columns);
  expect(await f.db.select().from(tableRowReferences)).toEqual(references);
  expect(await f.db.select().from(objectExtensionReferences)).toEqual(extensionReferences);
  expect(await f.db.select().from(entities).orderBy(asc(entities.entityId))).toEqual(identities);
  expect(await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id))).toEqual(history);
  expect((await repo().row(row.entityId)).entityId).toBe(row.entityId);
  expect((await repo().row(sourceRow.entityId)).values[column.id]).toMatchObject([
    { entityId: row.entityId },
  ]);
  expect((await readObjectExtensions(ctx(), extension)).values[column.id]).toMatchObject([
    { entityId: row.entityId },
  ]);
});

test("editors and other organizations cannot tear down a definition; admin cleanup can without content access", async () => {
  const table = await make("Private", [], ctx(f.bob));
  await tablesRepository(ctx(f.bob)).share(
    shareTable.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      actorEntityId: f.alice,
      level: "edit",
    }),
  );
  expect(await rejection(repo().delete(table.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(tablesRepository(ctx(f.outsider, f.orgB)).delete(table.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(dataTables)).toHaveLength(1);
  await tablesRepository(ctx(f.bob)).share(
    shareTable.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      actorEntityId: f.alice,
      level: null,
    }),
  );
  expect(await rejection(repo().get(table.entityId))).toBeInstanceOf(AccessDeniedError);
  await resourceRepository(ctx()).manage({
    organizationId: f.orgA,
    entityId: table.entityId,
    type: "table",
    action: "delete",
  });
  expect(await f.db.select().from(dataTables)).toEqual([]);
  expect(await f.db.select().from(entities).where(eq(entities.entityId, table.entityId))).toEqual([
    expect.objectContaining({ deletedAt: expect.any(Date) }),
  ]);
});
