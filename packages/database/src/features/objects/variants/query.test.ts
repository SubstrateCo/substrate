import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { entityGrants } from "../../../core/permissions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { tablesRepository } from "../../tables/repository";
import { taskRepository } from "../../tasks/repository";
import { dealVariantScope, type VariantScope } from "./catalog";
import { queryVariantRecordIds } from "./query";
import { objectVariantCatalogs, objectVariantRecords } from "./schema";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const apps = { task: "tasks", deal: "crm", table_row: "tables" } as const;
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) => {
  let userId = "alice";
  if (actorEntityId === f.bob) userId = "bob";
  if (actorEntityId === f.outsider) userId = "outsider";
  return new RepositoryContext(f.db, { organizationId, actorEntityId, userId });
};

function catalog() {
  const variantId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  const nextStateId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const retiredId = crypto.randomUUID();
  const plainId = crypto.randomUUID();
  const value: VariantCatalog = {
    variants: [
      { id: variantId, name: "Work", fields: [], lifecycleId },
      { id: retiredId, name: "Old", fields: [], retired: true },
      { id: plainId, name: "Plain", fields: [] },
    ],
    lifecycles: [
      {
        id: lifecycleId,
        name: "Flow",
        initialStateId: stateId,
        states: [
          { id: stateId, name: "Open", category: "not_started" },
          { id: nextStateId, name: "Done", category: "completed" },
        ],
      },
    ],
  };
  return { value, variantId, stateId, nextStateId, retiredId, plainId };
}

async function enroll(
  scope: VariantScope,
  entityIds: string[],
  selection: ReturnType<typeof catalog>,
  organizationId = f.orgA,
) {
  await f.db
    .insert(objectVariantCatalogs)
    .values({ organizationId, ...scope, catalog: selection.value, revision: 2 })
    .onConflictDoUpdate({
      target: [
        objectVariantCatalogs.organizationId,
        objectVariantCatalogs.objectKey,
        objectVariantCatalogs.scopeId,
      ],
      set: { catalog: selection.value, revision: 2 },
    });
  if (entityIds.length)
    await f.db
      .insert(objectVariantRecords)
      .values(
        entityIds.map((entityId) => ({
          organizationId,
          ...scope,
          entityId,
          variantId: selection.variantId,
          stateId: selection.stateId,
          // A catalog rename need not rewrite every record's selection revision.
          revision: 1,
        })),
      )
      .onConflictDoUpdate({
        target: objectVariantRecords.entityId,
        set: { variantId: selection.variantId, stateId: selection.stateId, revision: 1 },
      });
}

async function records(objectKey: VariantScope["objectKey"], count: number) {
  const first = await recordFixtures[objectKey](ctx());
  const [header] = await f.db
    .select({ accessEntityId: entities.accessEntityId })
    .from(entities)
    .where(eq(entities.entityId, first.entityId));
  const scope: VariantScope =
    objectKey === "deal" ? dealVariantScope : { objectKey, scopeId: header!.accessEntityId };
  const ids = [first.entityId];
  for (let index = 1; index < count; index++) {
    if (objectKey === "task") {
      const task = await taskRepository(ctx()).create({
        projectEntityId: scope.scopeId,
        title: "Private work",
      });
      ids.push(task.entityId);
    } else if (objectKey === "table_row") {
      const { rows } = await tablesRepository(ctx()).mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: scope.scopeId,
          expectedSchemaVersion: 1,
          mutations: [{ action: "create", values: {} }],
        }),
      );
      ids.push(rows[0]!.entityId);
    } else {
      ids.push((await recordFixtures.deal(ctx())).entityId);
    }
  }
  return { scope, ids: ids.sort() };
}

for (const objectKey of ["task", "deal", "table_row"] as const) {
  test(`${objectKey} variant/state IDs use bounded keyset pages and stable catalog IDs`, async () => {
    const { scope, ids } = await records(objectKey, 4);
    const selection = catalog();
    await enroll(scope, ids, selection);
    await f.db
      .update(objectVariantRecords)
      .set({ stateId: selection.nextStateId })
      .where(eq(objectVariantRecords.entityId, ids[3]!));
    const input = { scope, variantId: selection.variantId, expectedRevision: 2, limit: 2 };
    const first = await queryVariantRecordIds(ctx(), input);
    expect(first).toEqual({ revision: 2, entityIds: ids.slice(0, 2), afterEntityId: ids[1]! });
    expect(
      await queryVariantRecordIds(ctx(), { ...input, afterEntityId: first.afterEntityId! }),
    ).toEqual({ revision: 2, entityIds: ids.slice(2), afterEntityId: null });
    expect(
      await queryVariantRecordIds(ctx(), { ...input, stateId: selection.stateId, limit: 100 }),
    ).toEqual({ revision: 2, entityIds: ids.slice(0, 3), afterEntityId: null });
    expect(await queryVariantRecordIds(ctx(), { ...input, afterEntityId: ids[3] })).toEqual({
      revision: 2,
      entityIds: [],
      afterEntityId: null,
    });
    if (objectKey !== "deal") {
      const other = await records(objectKey, 1);
      await enroll(other.scope, other.ids, selection);
      expect((await queryVariantRecordIds(ctx(), { ...input, limit: 100 })).entityIds).toEqual(ids);
    }
    // Labels are not query identifiers, and a rename does not change the selection IDs.
    selection.value.variants[0]!.name = "Renamed";
    selection.value.lifecycles[0]!.states[0]!.name = "Renamed state";
    await f.db.update(objectVariantCatalogs).set({ catalog: selection.value });
    expect(
      (await queryVariantRecordIds(ctx(), { ...input, stateId: selection.stateId })).entityIds,
    ).toEqual(ids.slice(0, 2));
  });

  test(`${objectKey} queries preserve private visibility, organization and app boundaries`, async () => {
    // Alice is a workspace owner, but has no grant on Bob's private records.
    const privateRecord = await recordFixtures[objectKey](ctx(f.bob));
    const [header] = await f.db
      .select({ accessEntityId: entities.accessEntityId })
      .from(entities)
      .where(eq(entities.entityId, privateRecord.entityId));
    const scope: VariantScope =
      objectKey === "deal" ? dealVariantScope : { objectKey, scopeId: header!.accessEntityId };
    const selection = catalog();
    await enroll(scope, [privateRecord.entityId], selection);
    const input = { scope, variantId: selection.variantId, limit: 1 };
    if (objectKey === "deal") {
      expect(await queryVariantRecordIds(ctx(), input)).toEqual({
        revision: 2,
        entityIds: [],
        afterEntityId: null,
      });
      const visible = await recordFixtures.deal(ctx());
      await enroll(scope, [visible.entityId], selection);
      expect(await queryVariantRecordIds(ctx(), input)).toEqual({
        revision: 2,
        entityIds: [visible.entityId],
        afterEntityId: null,
      });
      // A cursor is only a seek value; it must not reveal its hidden record's title or state.
      const after = await queryVariantRecordIds(ctx(), {
        ...input,
        afterEntityId: privateRecord.entityId,
      });
      expect(after.entityIds).toEqual(
        visible.entityId > privateRecord.entityId ? [visible.entityId] : [],
      );
    } else {
      expect(await rejection(queryVariantRecordIds(ctx(), input))).toBeInstanceOf(
        AccessDeniedError,
      );
    }
    if (objectKey === "table_row")
      await f.db.insert(organizationApps).values({
        organizationId: f.orgB,
        appId: "tables",
        enabled: true,
      });
    if (objectKey === "deal") await enroll(dealVariantScope, [], selection, f.orgB);
    const foreign = queryVariantRecordIds(ctx(f.outsider, f.orgB), input);
    if (objectKey === "deal")
      expect(await foreign).toEqual({ revision: 2, entityIds: [], afterEntityId: null });
    else expect(await rejection(foreign)).toBeInstanceOf(AccessDeniedError);
    expect((await queryVariantRecordIds(ctx(f.bob), input)).entityIds).toEqual([
      privateRecord.entityId,
    ]);
    await f.db
      .update(organizationApps)
      .set({ enabled: false })
      .where(
        and(
          eq(organizationApps.organizationId, f.orgA),
          eq(organizationApps.appId, apps[objectKey]),
        ),
      );
    expect(await rejection(queryVariantRecordIds(ctx(f.bob), input))).toBeInstanceOf(
      AppDisabledError,
    );
  });
}

test("variant lookups reject missing, retired, foreign-lifecycle and stale selections", async () => {
  const { scope, ids } = await records("task", 1);
  const selection = catalog();
  await enroll(scope, ids, selection);
  const input = { scope, variantId: selection.variantId };
  for (const invalid of [
    { variantId: "Work" },
    { variantId: crypto.randomUUID() },
    { variantId: selection.retiredId },
    { stateId: "Open" },
    { stateId: crypto.randomUUID() },
    { variantId: selection.plainId, stateId: selection.stateId },
    { afterEntityId: "invalid" },
    { limit: 0 },
    { limit: 101 },
    { expectedRevision: -1 },
    { expectedRevision: 1.5 },
  ])
    expect(await rejection(queryVariantRecordIds(ctx(), { ...input, ...invalid }))).toBeInstanceOf(
      ValidationError,
    );
  expect(
    await rejection(queryVariantRecordIds(ctx(), { ...input, expectedRevision: 1 })),
  ).toBeInstanceOf(ConflictError);
  await f.db
    .update(objectVariantRecords)
    .set({ variantId: selection.plainId, stateId: null })
    .where(eq(objectVariantRecords.entityId, ids[0]!));
  expect(await queryVariantRecordIds(ctx(), { scope, variantId: selection.plainId })).toEqual({
    revision: 2,
    entityIds: ids,
    afterEntityId: null,
  });
  expect(await queryVariantRecordIds(ctx(), input)).toEqual({
    revision: 2,
    entityIds: [],
    afterEntityId: null,
  });
});

test("an authorized scope without a catalog cannot be queried with a guessed variant", async () => {
  const project = await recordFixtures.project(ctx());
  const input = {
    scope: { objectKey: "task" as const, scopeId: project.entityId },
    variantId: crypto.randomUUID(),
  };
  expect(await rejection(queryVariantRecordIds(ctx(), input))).toBeInstanceOf(ValidationError);
  expect(
    await rejection(queryVariantRecordIds(ctx(), { ...input, expectedRevision: 1 })),
  ).toBeInstanceOf(ConflictError);
});

test("record deletion and revoked container grants remove IDs from subsequent pages", async () => {
  const { scope, ids } = await records("task", 4);
  const selection = catalog();
  await enroll(scope, ids, selection);
  const input = { scope, variantId: selection.variantId, limit: 1 };
  const first = await queryVariantRecordIds(ctx(), input);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(inArray(entities.entityId, [ids[1]!, ids[2]!]));
  expect(
    await queryVariantRecordIds(ctx(), { ...input, afterEntityId: first.afterEntityId! }),
  ).toEqual({ revision: 2, entityIds: [ids[3]!], afterEntityId: null });
  await f.db
    .delete(entityGrants)
    .where(and(eq(entityGrants.entityId, scope.scopeId), eq(entityGrants.actorEntityId, f.alice)));
  expect(await rejection(queryVariantRecordIds(ctx(), input))).toBeInstanceOf(AccessDeniedError);
});
