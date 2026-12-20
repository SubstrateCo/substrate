import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import type { VariantChange } from "../../../core/objects/events";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { entityActivity, agentWorkItems, organizationApps } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { recordActivity } from "../../activity/activity";
import { dealVariantScope } from "../../objects/variants/catalog";
import { objectVariantCatalogs } from "../../objects/variants/schema";
import { tablesRepository } from "../../tables/repository";
import { startTurn } from "../host/lifecycle/lifecycle";
import { matchActivities } from "./events/activity-match";
import { subscriptionEventBodies } from "./events/delivery";
import { objectBindingLive } from "./object-binding-live";
import { bindObjectFields } from "./object-bindings";
import { agentObjectBindings } from "./object-bindings.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const ready = () => new Date(Date.now() + 70_000);

async function fixture(scope: "record" | "type" = "record") {
  const x = await subscriptionFixture(f);
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const review = crypto.randomUUID();
  await f.db.insert(objectVariantCatalogs).values({
    organizationId: f.orgA,
    objectKey: "task",
    scopeId: x.project.entityId,
    catalog: {
      variants: [{ id: variantId, name: "Review", fields: [], lifecycleId }],
      lifecycles: [
        {
          id: lifecycleId,
          name: "Review",
          initialStateId: draft,
          states: [
            { id: draft, name: "Draft", category: "todo" },
            { id: review, name: "Review", category: "in_progress" },
          ],
        },
      ],
    },
  });
  const subscription = await x.subscribe({
    scope,
    ...(scope === "record" ? { recordId: x.task.entityId } : { recordTypes: ["task" as const] }),
    groups: ["content"],
    instructions: "Review lifecycle transitions.",
  });
  const input = {
    definitionId: "task",
    expectedRevision: 0,
    fields: [],
    variant: {
      scopeId: x.project.entityId,
      variantId,
      expectedRevision: 1,
      fromStateId: draft,
      toStateId: review,
    },
  };
  const binding = await bindObjectFields(context(), subscription.id, input);
  const change: VariantChange = {
    objectKey: "task",
    scopeId: x.project.entityId,
    revision: 1,
    before: { variantId, stateId: draft, revision: 1, version: 0 },
    after: { variantId, stateId: review, revision: 1, version: 1 },
  };
  const emit = (
    variantChange = change,
    action: "updated" | "status_changed" = "status_changed",
    actor = f.alice,
  ) =>
    x.run((db) =>
      recordActivity(new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: actor }), {
        entityId: x.task.entityId,
        action,
        objectOnly: true,
        variantChange,
      }),
    );
  return { ...x, subscription, input, binding, change, emit };
}

test("private lifecycle transitions use one activity receipt, without widening ordinary subscriptions", async () => {
  const x = await fixture();
  await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Ordinary content only.",
  });
  const first = await x.emit(x.change, "updated");
  const [item] = await x.items();
  expect(await x.items()).toHaveLength(1);
  expect(item!.sourceRef).toMatchObject({
    subscriptionId: x.subscription.id,
    activityIds: [first.id],
  });
  const [audit] = await f.db.select().from(entityActivity).where(eq(entityActivity.id, first.id));
  expect(audit!.changes).toBeNull();
  expect(audit).not.toHaveProperty("variantChange");
  await x.run((db) =>
    matchActivities(
      db,
      f.orgA,
      f.alice,
      [
        {
          ...audit!,
          variantChange: x.change,
          objectOnly: true,
          accessEntityId: x.project.entityId,
          responsibleActorEntityId: null,
          subscribed: true,
          responsibleAgent: null,
          schemaRevision: 1,
        },
      ],
      new Set(),
    ),
  );
  expect(await x.items()).toHaveLength(1);
  const [live] = await f.db
    .select({
      live: objectBindingLive(
        agentWorkItems.organizationId,
        agentWorkItems.agentActorEntityId,
        agentWorkItems.sourceRef,
      ),
    })
    .from(agentWorkItems)
    .where(eq(agentWorkItems.id, item!.id));
  expect(live!.live).toBe(true);
});

test("lifecycle matching uses the private event, filters scope and states, and suppresses self events", async () => {
  const x = await fixture("type");
  await x.emit({ ...x.change, scopeId: crypto.randomUUID() });
  await x.emit({ ...x.change, after: x.change.before! });
  await x.emit({ ...x.change, after: { ...x.change.after, stateId: crypto.randomUUID() } });
  await x.emit(x.change, "status_changed", x.agent.actorId);
  expect(await x.items()).toEqual([]);
  await x.emit();
  expect(await x.items()).toHaveLength(1);
});

test("selection-only watches ignore state changes within the same variant", async () => {
  const x = await fixture();
  await bindObjectFields(context(), x.subscription.id, {
    ...x.input,
    expectedRevision: x.binding.revision,
    variant: {
      scopeId: x.change.scopeId,
      variantId: x.change.after.variantId,
      expectedRevision: 1,
      changedTo: true,
    },
  });
  await x.emit();
  expect(await x.items()).toEqual([]);
  await x.emit({ ...x.change, before: undefined, after: x.change.before! });
  expect(await x.items()).toHaveLength(1);
});

test.each(["claim", "start"] as const)(
  "retired variant consent fails closed at %s",
  async (phase) => {
    const x = await fixture();
    await x.emit();
    expect(await x.items()).toHaveLength(1);
    const claimed = phase === "start" ? (await x.claim({}, ready()))[0] : undefined;
    if (phase === "start") expect(claimed).toBeDefined();
    const [catalog] = await f.db
      .select()
      .from(objectVariantCatalogs)
      .where(eq(objectVariantCatalogs.scopeId, x.project.entityId));
    await f.db
      .update(objectVariantCatalogs)
      .set({
        revision: 2,
        catalog: {
          ...catalog!.catalog,
          variants: catalog!.catalog.variants.map((variant) => ({ ...variant, retired: true })),
        },
      })
      .where(eq(objectVariantCatalogs.scopeId, x.project.entityId));
    if (claimed) {
      const outcome = await x.run((db) =>
        startTurn(db, x.identity, claimed.turn.id, { attempt: 1, droppedItemIds: [] }, ready()),
      );
      expect(outcome.status).not.toBe("running");
    } else expect(await x.claim({}, ready())).toEqual([]);
    await x.emit();
    expect(await x.items()).toHaveLength(1);
    const [binding] = await f.db
      .select()
      .from(agentObjectBindings)
      .where(eq(agentObjectBindings.subscriptionId, x.subscription.id));
    expect(binding!.disabledReason).not.toBeNull();
  },
);

test("variant provisioning requires owner consent, catalog access, valid states, revision and scope", async () => {
  const x = await fixture();
  const input = { ...x.input, expectedRevision: 1 };
  expect(
    await rejection(bindObjectFields(context(f.bob), x.subscription.id, input)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(bindObjectFields(context(x.agent.actorId), x.subscription.id, input)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      bindObjectFields(context(), x.subscription.id, {
        ...input,
        variant: { ...input.variant, expectedRevision: 2 },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      bindObjectFields(context(), x.subscription.id, {
        ...input,
        variant: { ...input.variant, toStateId: crypto.randomUUID() },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const privateProject = await f.forActor(f.bob).projects.create({ name: "Private" });
  expect(
    await rejection(
      bindObjectFields(context(), x.subscription.id, {
        ...input,
        variant: { ...input.variant, scopeId: privateProject.entityId },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const foreign = new RepositoryContext(f.db, {
    organizationId: f.orgB,
    actorEntityId: f.outsider,
  });
  expect(await rejection(bindObjectFields(foreign, x.subscription.id, input))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("explicit variant consent preserves existing content field filters", async () => {
  const x = await fixture();
  const filtered = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Only titled changes.",
  });
  await bindObjectFields(context(), filtered.id, x.input);
  await x.emit();
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: x.subscription.id }),
  ]);
});

test("a workspace deal watch skips private sources without retiring readable work", async () => {
  const x = await subscriptionFixture(f);
  const [stage] = await x.alice.crm.ensurePipeline();
  const company = await x.alice.companies.createCompany({ name: "Company" });
  const deal = await x.alice.crm.createDeal({
    title: "Readable",
    stageId: stage!.id,
    companyEntityId: company.entityId,
  });
  const hidden = await f
    .forActor(f.bob)
    .crm.createDeal({ title: "Private", stageId: stage!.id, companyEntityId: company.entityId });
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const review = crypto.randomUUID();
  await f.db.insert(objectVariantCatalogs).values({
    organizationId: f.orgA,
    ...dealVariantScope,
    catalog: {
      variants: [{ id: variantId, name: "Sales", fields: [], lifecycleId }],
      lifecycles: [
        {
          id: lifecycleId,
          name: "Sales",
          initialStateId: draft,
          states: [
            { id: draft, name: "Draft", category: stage!.id },
            { id: review, name: "Review", category: stage!.id },
          ],
        },
      ],
    },
  });
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["deal"],
    groups: ["content"],
    instructions: "Review sales transitions.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: "deal",
    expectedRevision: 0,
    fields: [],
    variant: {
      scopeId: dealVariantScope.scopeId,
      variantId,
      expectedRevision: 1,
      toStateId: review,
    },
  });
  const variantChange: VariantChange = {
    ...dealVariantScope,
    revision: 1,
    before: { variantId, stateId: draft, revision: 1, version: 0 },
    after: { variantId, stateId: review, revision: 1, version: 1 },
  };
  await x.run((db) =>
    recordActivity(new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.bob }), {
      entityId: hidden.entityId,
      action: "stage_changed",
      variantChange,
    }),
  );
  expect(await x.items()).toEqual([]);
  await x.run((db) =>
    recordActivity(new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }), {
      entityId: deal.entityId,
      action: "stage_changed",
      variantChange,
    }),
  );
  expect(await x.items()).toHaveLength(1);
  const [current] = await f.db
    .select()
    .from(agentObjectBindings)
    .where(eq(agentObjectBindings.subscriptionId, binding.subscriptionId));
  expect(current!.disabledReason).toBeNull();
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test("a variant-only row update uses its table audit even when its scalar audit is unchanged", async () => {
  const x = await subscriptionFixture(f);
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const repo = tablesRepository(context());
  const columnId = crypto.randomUUID();
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Reviews",
      columns: [{ id: columnId, name: "Title", type: "text" }],
    }),
  );
  const { rows } = await repo.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: { [columnId]: "Review" } }],
    }),
  );
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const review = crypto.randomUUID();
  await f.db.insert(objectVariantCatalogs).values({
    organizationId: f.orgA,
    objectKey: "table_row",
    scopeId: table.entityId,
    catalog: {
      variants: [{ id: variantId, name: "Review", fields: [], lifecycleId }],
      lifecycles: [
        {
          id: lifecycleId,
          name: "Review",
          initialStateId: draft,
          states: [
            { id: draft, name: "Draft", category: "open" },
            { id: review, name: "Review", category: "open" },
          ],
        },
      ],
    },
  });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: table.entityId,
    groups: ["content"],
    instructions: "Review row transitions.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: table.entityId,
    expectedRevision: 0,
    fields: [],
    variant: { scopeId: table.entityId, variantId, expectedRevision: 1, toStateId: review },
  });
  const audit = await x.run((db) =>
    recordActivity(new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }), {
      entityId: table.entityId,
      relatedEntityId: rows[0]!.entityId,
      action: "row_updated",
      changes: { before: {}, after: {} },
      variantChange: {
        objectKey: "table_row",
        scopeId: table.entityId,
        revision: 1,
        before: { variantId, stateId: draft, revision: 1, version: 0 },
        after: { variantId, stateId: review, revision: 1, version: 1 },
      },
    }),
  );
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ activityIds: [audit.id] }),
  ]);
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test.each([false, true])(
  "safe catalog renames retain stable IDs for new events and queued work (queued=%s)",
  async (queued) => {
    const x = await fixture();
    if (queued) await x.emit();
    const [stored] = await f.db
      .select()
      .from(objectVariantCatalogs)
      .where(eq(objectVariantCatalogs.scopeId, x.project.entityId));
    await f.db
      .update(objectVariantCatalogs)
      .set({
        revision: 2,
        catalog: {
          ...stored!.catalog,
          variants: stored!.catalog.variants.map((variant) => ({
            ...variant,
            name: "Renamed variant",
          })),
          lifecycles: stored!.catalog.lifecycles.map((lifecycle) => ({
            ...lifecycle,
            name: "Renamed lifecycle",
            states: lifecycle.states.map((state) => ({ ...state, name: "Renamed state" })),
          })),
        },
      })
      .where(eq(objectVariantCatalogs.scopeId, x.project.entityId));
    expect(
      await rejection(
        bindObjectFields(context(), x.subscription.id, { ...x.input, expectedRevision: 1 }),
      ),
    ).toBeInstanceOf(ValidationError);
    if (!queued) {
      await x.emit();
      expect(await x.items()).toEqual([]);
      await x.emit({ ...x.change, revision: 2, after: { ...x.change.after, revision: 2 } });
    }
    expect(await x.items()).toHaveLength(1);
    const [claimed] = await x.claim({}, ready());
    expect(claimed).toBeDefined();
    const started = await x.run((db) =>
      startTurn(db, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }, ready()),
    );
    expect(started.status).toBe("running");
    const [binding] = await f.db
      .select()
      .from(agentObjectBindings)
      .where(eq(agentObjectBindings.subscriptionId, x.subscription.id));
    expect(binding!.disabledReason).toBeNull();
  },
);

test("combined native fields and conditions use only the variant's private command patch", async () => {
  const x = await fixture();
  await bindObjectFields(context(), x.subscription.id, {
    ...x.input,
    expectedRevision: 1,
    fields: [{ id: "title", type: "text" }],
    variant: {
      scopeId: x.input.variant.scopeId,
      variantId: x.input.variant.variantId,
      expectedRevision: 1,
    },
    conditions: [{ fieldId: "title", operator: "equals", value: "Review me" }],
  });
  const ordinary = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Ordinary title changes.",
  });
  await bindObjectFields(context(), ordinary.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  const selected = { ...x.change, before: { ...x.change.after, version: 0 } };
  await x.emit({ ...selected, patch: { before: { title: "Old" }, after: { title: "Not yet" } } });
  expect(await x.items()).toEqual([]);
  const audit = await x.emit({
    ...selected,
    patch: { before: { title: "Old" }, after: { title: "Review me" } },
  });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: x.subscription.id, activityIds: [audit.id] }),
  ]);
  const [stored] = await f.db.select().from(entityActivity).where(eq(entityActivity.id, audit.id));
  expect(stored!.changes).toBeNull();
  expect(JSON.stringify(stored)).not.toContain("Review me");
  const [item] = await x.items();
  expect((await subscriptionEventBodies(f.db, [item!])).get(item!.id)).not.toContain("Review me");
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test("retired state filters reject activation, delivery and queued claims without broad fallback", async () => {
  const x = await fixture();
  await x.emit();
  const [stored] = await f.db
    .select()
    .from(objectVariantCatalogs)
    .where(eq(objectVariantCatalogs.scopeId, x.project.entityId));
  await f.db
    .update(objectVariantCatalogs)
    .set({
      revision: 2,
      catalog: {
        ...stored!.catalog,
        lifecycles: stored!.catalog.lifecycles.map((lifecycle) => ({
          ...lifecycle,
          states: lifecycle.states.map((state) => ({ ...state, retired: true })),
        })),
      },
    })
    .where(eq(objectVariantCatalogs.scopeId, x.project.entityId));
  expect(
    await rejection(
      bindObjectFields(context(), x.subscription.id, {
        ...x.input,
        expectedRevision: 1,
        variant: { ...x.input.variant, expectedRevision: 2 },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await x.emit({ ...x.change, revision: 2, after: { ...x.change.after, revision: 2 } });
  expect(await x.items()).toHaveLength(1);
  expect(await x.claim({}, ready())).toEqual([]);
});
