import { columnDefinition } from "@substrate/contracts/objects/fields";
import type { VariantCatalog } from "@substrate/contracts/objects/variants";

import { objectExtensionValues } from "../../../core/objects/extensions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { provisionExtensionFields } from "../extensions/catalog";
import { patchObjectExtensions, readObjectExtensions } from "../extensions/repository";
import type { VariantScope } from "./catalog";
import { prepareVariant, readVariantMetadata } from "./records";
import { objectVariantCatalogs } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId: "alice" });

async function fixture() {
  const context = ctx();
  const project = await recordFixtures.project(context);
  const record = await context.transaction(async (tx) => {
    const parent = await tx.requireAccess(project.entityId, "edit", { type: "project" });
    const entity = await tx.createChildEntity("task", parent, { title: "Variant test" });
    await tx.db.insert(workspaceTasks(f.orgA)).values({
      organizationId: f.orgA,
      entityId: entity.entityId,
      projectEntityId: project.entityId,
    });
    return entity;
  });
  const access = await context.requireAccess(record.entityId, "edit");
  const scope: VariantScope = { objectKey: "task", scopeId: access.entity.accessEntityId };
  const field = columnDefinition.parse({ id: crypto.randomUUID(), name: "Reason", type: "text" });
  await provisionExtensionFields(context, {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [field],
  });
  const variantId = crypto.randomUUID();
  const catalog: VariantCatalog = {
    defaultVariantId: variantId,
    variants: [
      {
        id: variantId,
        name: "Issue",
        fields: [{ fieldId: field.id, required: true, defaultValue: "Initial" }],
      },
    ],
    lifecycles: [],
  };
  await f.db.insert(objectVariantCatalogs).values({
    organizationId: f.orgA,
    ...scope,
    catalog,
  });
  return { context, entityId: record.entityId, scope, field, variantId };
}

test("native preparation saves defaults and supplied scalars together, then preserves no-ops", async () => {
  const { context, entityId, scope, field, variantId } = await fixture();
  await context.transaction(async (tx) => {
    const prepared = await prepareVariant(tx, {
      scope,
      entityId,
      creating: true,
      extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [field.id]: "Supplied" } },
    });
    expect(prepared?.change?.after).toMatchObject({ variantId, version: 1 });
    expect(prepared?.selectionChange).toBe(prepared?.change);
    expect(prepared?.change).toMatchObject({
      patch: { before: { [field.id]: null }, after: { [field.id]: "Supplied" } },
    });
    await prepared!.save();
  });
  expect(await readObjectExtensions(context, { objectKey: "task", entityId })).toMatchObject({
    version: 1,
    values: { [field.id]: "Supplied" },
  });
  await context.transaction(async (tx) => {
    const prepared = await prepareVariant(tx, {
      scope,
      entityId,
      creating: false,
      write: { expectedRevision: 1, expectedVersion: 1 },
    });
    expect(prepared?.change).toBeUndefined();
    expect(prepared?.selectionChange?.after).toMatchObject({ variantId, version: 1, revision: 1 });
    await prepared!.save();
  });
  expect((await readVariantMetadata(context, scope, entityId))?.selection).toMatchObject({
    variantId,
    version: 1,
  });
  expect(
    await rejection(
      context.transaction(async (tx) => {
        await prepareVariant(tx, {
          scope,
          entityId,
          creating: false,
          write: { expectedRevision: 1, expectedVersion: 0 },
        });
      }),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("direct extension patches cannot clear a selected variant's required field", async () => {
  const { context, entityId, scope, field } = await fixture();
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  expect(
    await rejection(
      patchObjectExtensions(context, {
        objectKey: "task",
        entityId,
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        clear: [field.id],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await readObjectExtensions(context, { objectKey: "task", entityId })).values).toEqual({
    [field.id]: "Initial",
  });
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(1);
  const unchanged = await patchObjectExtensions(context, {
    objectKey: "task",
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [field.id]: "Initial" },
  });
  expect(unchanged.version).toBe(1);
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(1);
  await patchObjectExtensions(context, {
    objectKey: "task",
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [field.id]: "Updated" },
  });
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(2);
});

test("save rejects extension values changed after preparation and rolls back membership", async () => {
  const { context, entityId, scope, field } = await fixture();
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  expect(
    await rejection(
      context.transaction(async (tx) => {
        const prepared = await prepareVariant(tx, {
          scope,
          entityId,
          creating: false,
          changedFieldIds: [field.id],
        });
        await patchObjectExtensions(tx, {
          objectKey: "task",
          entityId,
          expectedSchemaVersion: 1,
          expectedVersion: 1,
          set: { [field.id]: "Concurrent" },
        });
        await prepared!.save();
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await readObjectExtensions(context, { objectKey: "task", entityId })).values).toEqual({
    [field.id]: "Initial",
  });
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(1);
});

test("two preparations cannot overwrite the same membership version", async () => {
  const { context, entityId, scope, field } = await fixture();
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  expect(
    await rejection(
      context.transaction(async (tx) => {
        const input = { scope, entityId, creating: false, changedFieldIds: [field.id] };
        const first = await prepareVariant(tx, input);
        const stale = await prepareVariant(tx, input);
        await first!.save();
        await stale!.save();
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(1);
});

test("preparation works before the native task row is inserted", async () => {
  const { context, scope, field } = await fixture();
  const entityId = await context.transaction(async (tx) => {
    const parent = await tx.requireAccess(scope.scopeId, "edit", { type: "project" });
    const entity = await tx.createChildEntity("task", parent, { title: "New task" });
    const prepared = await prepareVariant(tx, {
      scope,
      entityId: entity.entityId,
      creating: true,
    });
    await tx.db.insert(workspaceTasks(f.orgA)).values({
      organizationId: f.orgA,
      entityId: entity.entityId,
      projectEntityId: scope.scopeId,
    });
    await prepared!.save();
    return entity.entityId;
  });
  expect((await readObjectExtensions(context, { objectKey: "task", entityId })).values).toEqual({
    [field.id]: "Initial",
  });
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(1);
});

test("metadata checks record access and rejects a different scope", async () => {
  const { context, entityId, scope } = await fixture();
  expect(await rejection(readVariantMetadata(ctx(f.outsider), scope, entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      readVariantMetadata(
        context,
        {
          ...scope,
          scopeId: crypto.randomUUID(),
        },
        entityId,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a catalog change between preparation and save rolls back scalar extensions", async () => {
  const { context, entityId, scope, field } = await fixture();
  expect(
    await rejection(
      context.transaction(async (tx) => {
        const prepared = await prepareVariant(tx, {
          scope,
          entityId,
          creating: true,
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 0,
            set: { [field.id]: "Changed" },
          },
        });
        await tx.db
          .update(objectVariantCatalogs)
          .set({ revision: 2 })
          .where(eq(objectVariantCatalogs.scopeId, scope.scopeId));
        await prepared!.save();
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await readObjectExtensions(context, { objectKey: "task", entityId })).values).toEqual({});
  expect((await readVariantMetadata(context, scope, entityId))?.selection).toBeUndefined();
});

test("unconfigured native scopes still save supplied extensions and reject explicit variants", async () => {
  const { context, entityId, scope, field } = await fixture();
  await f.db.delete(objectVariantCatalogs).where(eq(objectVariantCatalogs.scopeId, scope.scopeId));
  await context.transaction(async (tx) => {
    const prepared = await prepareVariant(tx, {
      scope,
      entityId,
      creating: false,
      extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [field.id]: "Plain" } },
    });
    await prepared!.save();
  });
  expect((await readObjectExtensions(context, { objectKey: "task", entityId })).values).toEqual({
    [field.id]: "Plain",
  });
  expect(
    await rejection(
      prepareVariant(context, {
        scope,
        entityId,
        creating: false,
        write: { expectedRevision: 0, expectedVersion: 0 },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("direct variant extension writes reuse the value snapshot and claim the schema once", async () => {
  const { context, entityId, scope, field } = await fixture();
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  const recorded = recordQueries();
  const tracked = new RepositoryContext(recorded.db, context.scope);
  const result = await patchObjectExtensions(tracked, {
    objectKey: "task",
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [field.id]: "Updated" },
  });
  expect(result).toMatchObject({ version: 2, values: { [field.id]: "Updated" } });
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(2);
  // One value read, one actual value write, and one schema CAS per completed patch.
  expect(
    recorded.queries.filter((query) =>
      /^select .*extension_version.*from "ws_\w+"\."tasks"/is.test(query),
    ),
  ).toHaveLength(1);
  expect(
    recorded.queries.filter((query) =>
      /^update "ws_\w+"\."tasks"\s+set .*extension_version/is.test(query),
    ),
  ).toHaveLength(1);
  expect(
    recorded.queries.filter((query) => /^update "object_extension_schemas"/i.test(query)),
  ).toHaveLength(1);
});

test("native validation and no-op scalar patches do not rewrite extension values", async () => {
  const { context, entityId, scope, field } = await fixture();
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  const recorded = recordQueries();
  const tracked = new RepositoryContext(recorded.db, context.scope);
  await tracked.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: false }))!.save();
  });
  expect(
    recorded.queries.filter((query) =>
      /^update "ws_\w+"\."tasks"\s+set .*extension_version/is.test(query),
    ),
  ).toEqual([]);
  recorded.queries.length = 0;
  const result = await patchObjectExtensions(tracked, {
    objectKey: "task",
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [field.id]: "Initial" },
  });
  expect(result).toMatchObject({ version: 1, values: { [field.id]: "Initial" } });
  expect(
    recorded.queries.filter((query) =>
      /^update "ws_\w+"\."tasks"\s+set .*extension_version/is.test(query),
    ),
  ).toEqual([]);
  expect((await readVariantMetadata(context, scope, entityId))?.selection?.version).toBe(1);
});

test("creating a selection without extension changes does not insert an empty values row", async () => {
  const { context, entityId, scope, variantId } = await fixture();
  await f.db
    .update(objectVariantCatalogs)
    .set({
      catalog: {
        defaultVariantId: variantId,
        variants: [{ id: variantId, name: "Simple", fields: [] }],
        lifecycles: [],
      },
    })
    .where(eq(objectVariantCatalogs.scopeId, scope.scopeId));
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  expect(
    await f.db
      .select()
      .from(objectExtensionValues)
      .where(eq(objectExtensionValues.entityId, entityId)),
  ).toEqual([]);
  expect((await readVariantMetadata(context, scope, entityId))?.selection).toMatchObject({
    variantId,
    version: 1,
  });
  const result = await patchObjectExtensions(context, {
    objectKey: "task",
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
  });
  expect(result).toMatchObject({ values: {}, version: 0 });
  expect(
    await f.db
      .select()
      .from(objectExtensionValues)
      .where(eq(objectExtensionValues.entityId, entityId)),
  ).toEqual([]);
});

test("creation cannot clear the catalog default needed by a required field", async () => {
  const { context, entityId, scope, field } = await fixture();
  expect(
    await rejection(
      context.transaction(async (tx) => {
        const prepared = await prepareVariant(tx, {
          scope,
          entityId,
          creating: true,
          extensions: { expectedSchemaVersion: 1, expectedVersion: 0, clear: [field.id] },
        });
        await prepared!.save();
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await readVariantMetadata(context, scope, entityId))?.selection).toBeUndefined();
  expect(
    await f.db
      .select()
      .from(objectExtensionValues)
      .where(eq(objectExtensionValues.entityId, entityId)),
  ).toEqual([]);
});

test("combined scalar changes carry private field facts without implying a state transition", async () => {
  const { context, entityId, scope, field, variantId } = await fixture();
  const lifecycleId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  await f.db
    .update(objectVariantCatalogs)
    .set({
      catalog: {
        defaultVariantId: variantId,
        variants: [
          {
            id: variantId,
            name: "Issue",
            lifecycleId,
            fields: [{ fieldId: field.id, required: true, defaultValue: "Initial" }],
          },
        ],
        lifecycles: [
          {
            id: lifecycleId,
            name: "Progress",
            initialStateId: stateId,
            states: [{ id: stateId, name: "New", category: "not_started" }],
          },
        ],
      },
    })
    .where(eq(objectVariantCatalogs.scopeId, scope.scopeId));
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  await context.transaction(async (tx) => {
    const prepared = await prepareVariant(tx, {
      scope,
      entityId,
      creating: false,
      extensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        set: { [field.id]: "Changed" },
      },
    });
    expect(prepared?.change).toMatchObject({
      before: { variantId, stateId, version: 1 },
      after: { variantId, stateId, version: 2 },
      patch: { before: { [field.id]: "Initial" }, after: { [field.id]: "Changed" } },
    });
    await prepared!.save();
  });
  await context.transaction(async (tx) => {
    const prepared = await prepareVariant(tx, {
      scope,
      entityId,
      creating: false,
      extensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 2,
        set: { [field.id]: "Changed" },
      },
    });
    expect(prepared?.change).toBeUndefined();
    await prepared!.save();
  });
  const prepared = await prepareVariant(context, {
    scope,
    entityId,
    creating: false,
    values: { [field.id]: "External" },
    changedFieldIds: [field.id],
  });
  expect(prepared?.change).toMatchObject({ before: { version: 2 }, after: { version: 3 } });
  expect(Object.hasOwn(prepared!.change!, "patch")).toBe(false);
});

test("unchanged selection facts use the current catalog revision without rewriting membership", async () => {
  const { context, entityId, scope, variantId } = await fixture();
  await context.transaction(async (tx) => {
    await (await prepareVariant(tx, { scope, entityId, creating: true }))!.save();
  });
  await f.db
    .update(objectVariantCatalogs)
    .set({ revision: 2 })
    .where(eq(objectVariantCatalogs.scopeId, scope.scopeId));
  await context.transaction(async (tx) => {
    const prepared = await prepareVariant(tx, { scope, entityId, creating: false });
    expect(prepared?.change).toBeUndefined();
    expect(prepared?.selectionChange).toMatchObject({
      revision: 2,
      before: { variantId, revision: 1, version: 1 },
      after: { variantId, revision: 2, version: 1 },
    });
    await prepared!.save();
  });
  const metadata = await readVariantMetadata(context, scope, entityId);
  expect(metadata?.revision).toBe(2);
  expect(metadata?.selection).toMatchObject({ variantId, revision: 1, version: 1 });
});
