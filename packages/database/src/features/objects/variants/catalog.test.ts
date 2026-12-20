import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { columnDefinition, createTable } from "@substrate/contracts/tables/input";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { dealVariantScope, publishVariantCatalog, readVariantCatalog, type VariantScope } from "..";
import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { objectExtensionValues } from "../../../core/objects/extensions/schema";
import { member } from "../../../core/organizations/schema";
import { entityGrants } from "../../../core/permissions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { crmStages } from "../../crm/schema";
import { tablesRepository } from "../../tables/repository";
import { provisionExtensionFields } from "../extensions/catalog";
import { objectVariantCatalogs, objectVariantRecords } from "./schema";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const field = (type = "text", extra = {}) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: type, type, ...extra });
const empty = (): VariantCatalog => ({
  variants: [{ id: crypto.randomUUID(), name: "Standard", fields: [] }],
  lifecycles: [],
});

async function taskSetup() {
  const task = await recordFixtures.task(ctx());
  const access = await ctx().requireAccess(task.entityId, "view");
  const scope: VariantScope = { objectKey: "task", scopeId: access.entity.accessEntityId };
  const text = field();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [text],
  });
  const catalog = empty();
  catalog.variants[0]!.fields = [{ fieldId: text.id }];
  const stateId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  catalog.variants[0]!.lifecycleId = lifecycleId;
  catalog.lifecycles = [
    {
      id: lifecycleId,
      name: "Workflow",
      initialStateId: stateId,
      states: [
        { id: stateId, name: "New", category: "not_started" },
        { id: crypto.randomUUID(), name: "Done", category: "completed" },
      ],
    },
  ];
  const standard = standardTaskConfiguration(scope.scopeId).catalog;
  catalog.variants.push(...standard.variants);
  catalog.lifecycles.push(...standard.lifecycles);
  return { task, scope, text, catalog };
}

async function assign(setup: Awaited<ReturnType<typeof taskSetup>>) {
  await publishVariantCatalog(ctx(), setup.scope, 0, setup.catalog);
  await f.db.insert(objectVariantRecords).values({
    organizationId: f.orgA,
    ...setup.scope,
    entityId: setup.task.entityId,
    variantId: setup.catalog.variants[0]!.id,
    stateId: setup.catalog.lifecycles[0]!.initialStateId,
    revision: 1,
    version: 3,
  });
}

test("trusted initial publication preserves virtual Standard tasks while adding custom types", async () => {
  const { task, scope, catalog } = await taskSetup();
  const replacement = structuredClone(catalog);
  const standard = standardTaskConfiguration(scope.scopeId).catalog;
  replacement.variants = replacement.variants.filter(
    (variant) => variant.id !== standard.defaultVariantId,
  );
  expect(await rejection(publishVariantCatalog(ctx(), scope, 0, replacement))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readVariantCatalog(ctx(), scope)).toBeUndefined();
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect(
    await f.forActor(f.alice).tasks.update(task.entityId, { title: "Still editable" }),
  ).toMatchObject({
    title: "Still editable",
    status: "not_started",
  });
});

test("scope reads enforce grants, organization boundaries, and app availability", async () => {
  const { scope, catalog } = await taskSetup();
  expect(await readVariantCatalog(ctx(), scope)).toBeUndefined();
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog, revision: 1 });
  expect(await rejection(readVariantCatalog(ctx(f.bob), scope))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(readVariantCatalog(ctx(f.outsider, f.orgB), scope))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect(await rejection(readVariantCatalog(ctx(), scope))).toBeInstanceOf(AppDisabledError);
});

test("project publication requires a human owner, not edit access or workspace administration", async () => {
  const { scope, catalog } = await taskSetup();
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: scope.scopeId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(await rejection(publishVariantCatalog(ctx(f.bob), scope, 0, catalog))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db
    .update(entityGrants)
    .set({ level: "owner" })
    .where(eq(entityGrants.actorEntityId, f.bob));
  expect((await publishVariantCatalog(ctx(f.bob), scope, 0, catalog)).revision).toBe(1);
  const agent = await ownedAgent(f);
  expect(
    await rejection(publishVariantCatalog(ctx(agent.actorId), scope, 1, catalog)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("archived scopes and read contexts cannot publish", async () => {
  const { scope, catalog } = await taskSetup();
  const reader = RepositoryContext.forRead(f.db, ctx().scope);
  expect(await rejection(publishVariantCatalog(reader, scope, 0, catalog))).toBeInstanceOf(Error);
  expect(await readVariantCatalog(ctx(), scope)).toBeUndefined();
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, scope.scopeId));
  expect(await rejection(publishVariantCatalog(ctx(), scope, 0, catalog))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readVariantCatalog(ctx(), scope)).toBeUndefined();
});

test("concurrent publications and stale revisions cannot overwrite a catalog", async () => {
  const { scope, catalog } = await taskSetup();
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  const renamed = structuredClone(catalog);
  renamed.variants[0]!.name = "Renamed";
  const results = await Promise.allSettled([
    publishVariantCatalog(ctx(), scope, 1, renamed),
    publishVariantCatalog(ctx(), scope, 1, renamed),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const failed = results.find((result) => result.status === "rejected");
  expect(failed?.status === "rejected" && failed.reason).toBeInstanceOf(ConflictError);
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog: renamed, revision: 2 });
  expect(await rejection(publishVariantCatalog(ctx(), scope, 1, catalog))).toBeInstanceOf(
    ConflictError,
  );
  const [stored] = await f.db.select().from(objectVariantCatalogs);
  expect(stored?.writeRevision).toBe(1);
});

test("a record write claim invalidates a publication even when catalog revision is unchanged", async () => {
  const catalog = empty();
  await publishVariantCatalog(ctx(), dealVariantScope, 0, catalog);
  const loaded = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  class PausedContext extends RepositoryContext {
    calls = 0;
    override async requireActiveActor(actorEntityId = this.scope.actorEntityId) {
      const actor = await super.requireActiveActor(actorEntityId);
      if (++this.calls === 2) {
        loaded.resolve();
        await resume.promise;
      }
      return actor;
    }
  }
  const publishing = f.db.transaction((tx) =>
    publishVariantCatalog(new PausedContext(tx, ctx().scope), dealVariantScope, 1, catalog),
  );
  try {
    await loaded.promise;
    await f.db.update(objectVariantCatalogs).set({
      writeRevision: sql`${objectVariantCatalogs.writeRevision} + 1`,
    });
  } finally {
    resume.resolve();
  }
  expect(await rejection(publishing)).toBeInstanceOf(ConflictError);
  expect(await readVariantCatalog(ctx(), dealVariantScope)).toEqual({ catalog, revision: 1 });
  expect((await f.db.select().from(objectVariantCatalogs))[0]?.writeRevision).toBe(1);
});

test("publication rejects native fields, invalid defaults, and unknown categories atomically", async () => {
  const { scope, catalog, text } = await taskSetup();
  const invalid = [
    { ...catalog, variants: [{ ...catalog.variants[0]!, fields: [{ fieldId: "status" }] }] },
    {
      ...catalog,
      variants: [
        {
          ...catalog.variants[0]!,
          fields: [{ fieldId: text.id, defaultValue: 42 }],
        },
      ],
    },
    {
      ...catalog,
      lifecycles: [
        {
          ...catalog.lifecycles[0]!,
          states: [{ ...catalog.lifecycles[0]!.states[0]!, category: "unknown" }],
        },
      ],
    },
  ];
  for (const proposed of invalid) {
    expect(await rejection(publishVariantCatalog(ctx(), scope, 0, proposed))).toBeInstanceOf(
      ValidationError,
    );
    expect(await readVariantCatalog(ctx(), scope)).toBeUndefined();
  }
});

test("retired states retain their identity and cannot be reopened by republishing", async () => {
  const { scope, catalog } = await taskSetup();
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  const retired = structuredClone(catalog);
  retired.lifecycles[0]!.states[1]!.retired = true;
  await publishVariantCatalog(ctx(), scope, 1, retired);
  expect(await rejection(publishVariantCatalog(ctx(), scope, 2, catalog))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog: retired, revision: 2 });
});

test("existing variant fields, lifecycle IDs, states, and categories cannot be removed or rebound", async () => {
  const { scope, catalog } = await taskSetup();
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  const invalid: VariantCatalog[] = [
    { ...catalog, variants: [] },
    { ...catalog, variants: [{ ...catalog.variants[0]!, fields: [] }] },
    { ...catalog, variants: [{ ...catalog.variants[0]!, lifecycleId: undefined }] },
    {
      ...catalog,
      lifecycles: [
        {
          ...catalog.lifecycles[0]!,
          states: catalog.lifecycles[0]!.states.slice(0, 1),
        },
      ],
    },
    {
      ...catalog,
      lifecycles: [
        {
          ...catalog.lifecycles[0]!,
          states: catalog.lifecycles[0]!.states.map((state) => ({
            ...state,
            category: "in_progress",
          })),
        },
      ],
    },
  ];
  for (const proposed of invalid) {
    expect(await rejection(publishVariantCatalog(ctx(), scope, 1, proposed))).toBeInstanceOf(
      ValidationError,
    );
    expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog, revision: 1 });
  }
});

test("tightening requirements needs a migration and never backfills defaults or rewrites selections", async () => {
  const setup = await taskSetup();
  await assign(setup);
  const { scope, catalog, text, task } = setup;
  const required = structuredClone(catalog);
  required.variants[0]!.fields[0] = { fieldId: text.id, required: true, defaultValue: "New only" };
  expect(await rejection(publishVariantCatalog(ctx(), scope, 1, required))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog, revision: 1 });
  expect(await f.db.select().from(objectExtensionValues)).toHaveLength(0);
  await f.db.insert(objectExtensionValues).values({
    organizationId: f.orgA,
    objectKey: "task",
    entityId: task.entityId,
    values: { [text.id]: "   " },
    version: 4,
  });
  expect(await rejection(publishVariantCatalog(ctx(), scope, 1, required))).toBeInstanceOf(
    ValidationError,
  );
  const [selection] = await f.db.select().from(objectVariantRecords);
  expect(selection).toMatchObject({ revision: 1, version: 3, variantId: catalog.variants[0]!.id });
  const [values] = await f.db.select().from(objectExtensionValues);
  expect(values).toMatchObject({ values: { [text.id]: "   " }, version: 4 });
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog, revision: 1 });
});

test("state requirements cannot be tightened or weakened by republication", async () => {
  const setup = await taskSetup();
  await assign(setup);
  const required = structuredClone(setup.catalog);
  required.lifecycles[0]!.states[0]!.requiredFieldIds = [setup.text.id];
  expect(await rejection(publishVariantCatalog(ctx(), setup.scope, 1, required))).toBeInstanceOf(
    ValidationError,
  );
  expect((await readVariantCatalog(ctx(), setup.scope))?.revision).toBe(1);
  const another = await recordFixtures.project(ctx());
  const scope: VariantScope = { objectKey: "task", scopeId: another.entityId };
  await publishVariantCatalog(ctx(), scope, 0, required);
  expect(await rejection(publishVariantCatalog(ctx(), scope, 1, setup.catalog))).toBeInstanceOf(
    ValidationError,
  );
});

test("newly scoping shared fields requires migration even when added in a new variant", async () => {
  const { scope, catalog, text } = await taskSetup();
  const shared = field();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 1,
    fields: [text, shared],
  });
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  const proposed = structuredClone(catalog);
  proposed.variants.push({
    id: crypto.randomUUID(),
    name: "New",
    fields: [{ fieldId: shared.id }],
  });
  expect(await rejection(publishVariantCatalog(ctx(), scope, 1, proposed))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog, revision: 1 });
});

test("retirement preserves existing selections and is not deletion or reactivation", async () => {
  const setup = await taskSetup();
  await assign(setup);
  const retired = structuredClone(setup.catalog);
  retired.variants[0]!.retired = true;
  expect((await publishVariantCatalog(ctx(), setup.scope, 1, retired)).revision).toBe(2);
  expect((await f.db.select().from(objectVariantRecords))[0]).toMatchObject({
    variantId: retired.variants[0]!.id,
    revision: 1,
    version: 3,
  });
  expect(
    await rejection(publishVariantCatalog(ctx(), setup.scope, 2, setup.catalog)),
  ).toBeInstanceOf(ValidationError);
});

test("deal catalogs are workspace scoped, human-admin managed, and use CRM stage UUIDs", async () => {
  const stageId = crypto.randomUUID();
  await f.db.insert(crmStages).values({
    id: stageId,
    organizationId: f.orgA,
    name: "Qualified",
    position: 0,
  });
  const catalog = empty();
  const stateId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  catalog.variants[0]!.lifecycleId = lifecycleId;
  catalog.lifecycles = [
    {
      id: lifecycleId,
      name: "Pipeline",
      initialStateId: stateId,
      states: [{ id: stateId, name: "Qualified", category: stageId }],
    },
  ];
  expect(
    await rejection(publishVariantCatalog(ctx(f.bob), dealVariantScope, 0, catalog)),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await publishVariantCatalog(ctx(), dealVariantScope, 0, catalog)).revision).toBe(1);
  expect(await readVariantCatalog(ctx(f.bob), dealVariantScope)).toEqual({ catalog, revision: 1 });
  expect(await readVariantCatalog(ctx(f.outsider, f.orgB), dealVariantScope)).toBeUndefined();
  expect(
    await rejection(readVariantCatalog(ctx(), { ...dealVariantScope, scopeId: stageId })),
  ).toBeInstanceOf(ValidationError);
});

test("already retired CRM stages cannot be bound by a new publication", async () => {
  const stageId = crypto.randomUUID();
  await f.db.insert(crmStages).values({
    id: stageId,
    organizationId: f.orgA,
    name: "Old",
    position: 0,
    retired: true,
  });
  const catalog = empty();
  const stateId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  catalog.variants[0]!.lifecycleId = lifecycleId;
  catalog.lifecycles = [
    {
      id: lifecycleId,
      name: "Pipeline",
      initialStateId: stateId,
      states: [{ id: stateId, name: "Old", category: stageId }],
    },
  ];
  expect(
    await rejection(publishVariantCatalog(ctx(), dealVariantScope, 0, catalog)),
  ).toBeInstanceOf(ValidationError);
  expect(await readVariantCatalog(ctx(), dealVariantScope)).toBeUndefined();
});

test("rename and retirement read no record contents and use constant statements with private and deleted assignments", async () => {
  await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "bob-a"));
  const catalog = empty();
  await publishVariantCatalog(ctx(), dealVariantScope, 0, catalog);
  const renamed = structuredClone(catalog);
  renamed.variants[0]!.name = "Renamed";
  let revision = 1;
  const counts: number[] = [];
  for (const size of [1, 8]) {
    for (let index = 0; index < size; index++) {
      const deal = await recordFixtures.deal(ctx());
      await f.db.insert(objectVariantRecords).values({
        organizationId: f.orgA,
        ...dealVariantScope,
        entityId: deal.entityId,
        variantId: catalog.variants[0]!.id,
        revision: 1,
        version: 5,
      });
      if (index % 2 === 1)
        await f.db
          .update(entities)
          .set({ deletedAt: new Date() })
          .where(eq(entities.entityId, deal.entityId));
      expect(await rejection(ctx(f.bob).requireAccess(deal.entityId, "view"))).toBeInstanceOf(
        AccessDeniedError,
      );
    }
    const recorded = recordQueries();
    const publisher = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.bob,
    });
    renamed.variants[0]!.name = `Rename ${size}`;
    expect(
      (await publishVariantCatalog(publisher, dealVariantScope, revision++, renamed)).revision,
    ).toBe(revision);
    renamed.variants[0]!.retired = true;
    expect(
      (await publishVariantCatalog(publisher, dealVariantScope, revision++, renamed)).revision,
    ).toBe(revision);
    // Budget: no assignment/content reads, and no per-record growth for both publications.
    for (const table of ["object_variant_records", "object_extension_values", "crm_deals"])
      expect(recorded.queries.some((query) => selectsFrom(query, table))).toBe(false);
    counts.push(recorded.queries.length);
  }
  expect(counts[1]).toBe(counts[0]);
  expect(await readVariantCatalog(ctx(f.bob), dealVariantScope)).toEqual({
    catalog: renamed,
    revision: 5,
  });
  expect(
    (await f.db.select().from(objectVariantRecords)).every(
      (record) => record.revision === 1 && record.version === 5,
    ),
  ).toBe(true);
});

test("table catalogs use actual columns and generic lifecycle categories", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const text = field();
  const table = await tablesRepository(ctx()).create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Tracker",
      columns: [text],
    }),
  );
  const scope: VariantScope = { objectKey: "table_row", scopeId: table.entityId };
  const catalog = empty();
  const stateId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  catalog.variants[0]!.fields = [{ fieldId: text.id, defaultValue: "Draft" }];
  catalog.variants[0]!.lifecycleId = lifecycleId;
  catalog.lifecycles = [
    {
      id: lifecycleId,
      name: "Workflow",
      initialStateId: stateId,
      states: [{ id: stateId, name: "Open", category: "open" }],
    },
  ];
  expect((await publishVariantCatalog(ctx(), scope, 0, catalog)).revision).toBe(1);
  const invalid = structuredClone(catalog);
  invalid.variants[0]!.fields = [{ fieldId: crypto.randomUUID() }];
  expect(await rejection(publishVariantCatalog(ctx(), scope, 1, invalid))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readVariantCatalog(ctx(), scope)).toEqual({ catalog, revision: 1 });
});
