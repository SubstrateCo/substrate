import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { columnDefinition } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { ActorRepositories } from "../../../repositories";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { bindObjectFields } from "../../agent-work/subscriptions/object-bindings";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { readObjectExtensions } from "../../objects/extensions/repository";
import { dealVariantScope, publishVariantCatalog } from "../../objects/variants/catalog";
import { objectVariantRecords } from "../../objects/variants/schema";
import { createCrmFromMessageInContext } from "../from-message";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

async function renewalFixture() {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Renewal customer" });
  const stages = await a.crm.ensurePipeline();
  const initial = stages[0]!.id;
  const final = stages[1]!.id;
  const region = columnDefinition.parse({ id: crypto.randomUUID(), name: "Region", type: "text" });
  const approval = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Renewal approval",
    type: "text",
  });
  await provisionExtensionFields(ctx(), {
    objectKey: "deal",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [region, approval],
  });
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const review = crypto.randomUUID();
  const renewed = crypto.randomUUID();
  const catalog: VariantCatalog = {
    defaultVariantId: variantId,
    variants: [
      {
        id: variantId,
        name: "Renewal",
        fields: [
          { fieldId: region.id, required: true, defaultValue: "EMEA" },
          { fieldId: approval.id },
        ],
        lifecycleId,
      },
    ],
    lifecycles: [
      {
        id: lifecycleId,
        name: "Renewal review",
        initialStateId: draft,
        states: [
          { id: draft, name: "Draft", category: initial },
          { id: review, name: "Review", category: initial },
          { id: renewed, name: "Renewed", category: final },
        ],
        transitions: [
          { from: draft, to: review },
          { from: review, to: renewed, requiredFieldIds: [approval.id] },
          { from: renewed, to: draft },
        ],
      },
    ],
  };
  await publishVariantCatalog(ctx(), dealVariantScope, 0, catalog);
  const input = {
    title: "Annual renewal",
    companyEntityId: company.entityId,
    stageId: initial,
    requestId: crypto.randomUUID(),
    variant: { variantId, expectedRevision: 1, expectedVersion: 0 },
  };
  const selection = async (id: string) =>
    (
      await f.db.select().from(objectVariantRecords).where(eq(objectVariantRecords.entityId, id))
    )[0]!;
  return {
    a,
    input,
    selection,
    catalog,
    initial,
    final,
    variantId,
    draft,
    review,
    renewed,
    region,
    approval,
  };
}

test("Renewal commands preserve stage CAS, required gates, same-stage events, close rules and replay", async () => {
  const x = await renewalFixture();
  let deal = await x.a.crm.createDeal(x.input);
  expect(await x.selection(deal.entityId)).toMatchObject({
    variantId: x.variantId,
    stateId: x.draft,
    version: 1,
  });
  expect(
    await readObjectExtensions(ctx(), { objectKey: "deal", entityId: deal.entityId }),
  ).toMatchObject({
    values: { [x.region.id]: "EMEA" },
    version: 1,
  });
  expect((await x.a.crm.createDeal(x.input)).entityId).toBe(deal.entityId);
  expect(
    await rejection(
      x.a.crm.createDeal({ ...x.input, variant: { ...x.input.variant, stateId: x.review } }),
    ),
  ).toMatchObject({ name: "ConflictError" });
  const reviewInput = {
    expectedVersion: deal.version,
    requestId: crypto.randomUUID(),
    stageId: x.initial,
    outcome: "open" as const,
    lostReason: null,
    variant: { stateId: x.review, expectedRevision: 1, expectedVersion: 1 },
  };
  deal = await x.a.crm.transitionDeal(deal.entityId, reviewInput);
  expect(deal).toMatchObject({ stageId: x.initial, version: 2, closedAt: null });
  expect(await x.selection(deal.entityId)).toMatchObject({ stateId: x.review, version: 2 });
  const activity = (await x.a.activity.list(deal.entityId)).items;
  expect(activity.map(({ action }) => action)).toEqual(["stage_changed", "created", "updated"]);
  expect(activity[0]!.changedFields).toEqual([]);
  expect(activity[0]).not.toHaveProperty("variantChange");
  expect((await x.a.crm.transitionDeal(deal.entityId, reviewInput)).version).toBe(2);
  const finish = {
    expectedVersion: deal.version,
    requestId: crypto.randomUUID(),
    stageId: x.final,
    outcome: "won" as const,
    lostReason: null,
    variant: { stateId: x.renewed, expectedRevision: 1, expectedVersion: 2 },
  };
  for (const invalid of [
    { ...finish, variant: undefined },
    finish,
    { ...finish, expectedVersion: 1 },
    { ...finish, variant: { ...finish.variant, expectedVersion: 1 } },
  ]) {
    expect(await rejection(x.a.crm.transitionDeal(deal.entityId, invalid))).toMatchObject({
      name:
        invalid.expectedVersion === 1 || invalid.variant?.expectedVersion === 1
          ? "ConflictError"
          : "ValidationError",
    });
    expect((await x.a.crm.getDeal(deal.entityId)).deal).toMatchObject({
      version: 2,
      stageId: x.initial,
      outcome: "open",
      closedAt: null,
    });
    expect(await x.selection(deal.entityId)).toMatchObject({ stateId: x.review, version: 2 });
  }
  const approved = {
    ...finish,
    variantExtensions: {
      expectedSchemaVersion: 1,
      expectedVersion: 1,
      set: { [x.approval.id]: "Approved" },
    },
  };
  deal = await x.a.crm.transitionDeal(deal.entityId, approved);
  expect(deal).toMatchObject({ version: 3, stageId: x.final, outcome: "won", lostReason: null });
  expect(deal.closedAt).toBeInstanceOf(Date);
  expect(await x.selection(deal.entityId)).toMatchObject({ stateId: x.renewed, version: 3 });
  expect((await x.a.crm.transitionDeal(deal.entityId, approved)).closedAt).toEqual(deal.closedAt);
  const finishedActivity = (await x.a.activity.list(deal.entityId)).items;
  expect(finishedActivity).toHaveLength(5);
  expect(finishedActivity.filter(({ action }) => action === "stage_changed")).toHaveLength(2);
  expect(
    await rejection(
      x.a.crm.transitionDeal(deal.entityId, {
        ...approved,
        variant: { ...approved.variant, stateId: x.review },
      }),
    ),
  ).toMatchObject({ name: "ConflictError" });
  const reopened = await x.a.crm.transitionDeal(deal.entityId, {
    expectedVersion: deal.version,
    requestId: crypto.randomUUID(),
    stageId: x.initial,
    outcome: "open",
    lostReason: null,
    variant: { stateId: x.draft, expectedRevision: 1, expectedVersion: 3 },
  });
  expect(reopened).toMatchObject({
    stageId: x.initial,
    outcome: "open",
    closedAt: null,
    version: 4,
  });
});

test("Renewal rejects stage mismatches and denied writes atomically, including replay after revocation", async () => {
  const x = await renewalFixture();
  expect(await rejection(x.a.crm.createDeal({ ...x.input, stageId: x.final }))).toMatchObject({
    name: "ValidationError",
  });
  expect(await x.a.crm.listDeals()).toEqual([]);
  expect(await f.db.select().from(objectVariantRecords)).toEqual([]);
  const deal = await x.a.crm.createDeal(x.input);
  const input = {
    expectedVersion: 1,
    requestId: crypto.randomUUID(),
    stageId: x.initial,
    outcome: "open" as const,
    lostReason: null,
    variant: { stateId: x.review, expectedRevision: 1, expectedVersion: 1 },
  };
  for (const repos of [f.forActor(f.bob), f.forActor(f.outsider, f.orgB)]) {
    expect(await rejection(repos.crm.transitionDeal(deal.entityId, input))).toMatchObject({
      name: "AccessDeniedError",
    });
  }
  await x.a.crm.share(deal.entityId, f.bob, "edit");
  await f.forActor(f.bob).crm.transitionDeal(deal.entityId, input);
  await x.a.crm.revoke(deal.entityId, f.bob);
  expect(await rejection(f.forActor(f.bob).crm.transitionDeal(deal.entityId, input))).toMatchObject(
    {
      name: "AccessDeniedError",
    },
  );
  expect(await x.selection(deal.entityId)).toMatchObject({ stateId: x.review, version: 2 });
  await x.a.crm.archive(deal.entityId, true);
  expect(
    await rejection(
      x.a.crm.transitionDeal(deal.entityId, {
        ...input,
        requestId: crypto.randomUUID(),
        expectedVersion: 3,
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
});

test("retiring Renewal preserves existing state and does not allow arbitrary native stages", async () => {
  const x = await renewalFixture();
  const deal = await x.a.crm.createDeal(x.input);
  const retired = {
    ...x.catalog,
    defaultVariantId: undefined,
    variants: x.catalog.variants.map((variant) => ({ ...variant, retired: true })),
  };
  await publishVariantCatalog(ctx(), dealVariantScope, 1, retired);
  expect(
    await rejection(
      x.a.crm.createDeal({
        ...x.input,
        requestId: crypto.randomUUID(),
        variant: { variantId: x.variantId, expectedRevision: 2, expectedVersion: 0 },
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
  expect(
    await rejection(
      x.a.crm.transitionDeal(deal.entityId, {
        expectedVersion: deal.version,
        requestId: crypto.randomUUID(),
        stageId: x.final,
        outcome: "open",
        lostReason: null,
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
  expect(await x.selection(deal.entityId)).toMatchObject({
    variantId: x.variantId,
    stateId: x.draft,
  });
  expect((await x.a.crm.getDeal(deal.entityId)).deal.stageId).toBe(x.initial);
});

test("no-catalog deal commands do not add variant statements or variant rows", async () => {
  const a = f.forActor(f.alice);
  const company = await a.companies.createCompany({ name: "Ordinary customer" });
  const stages = await a.crm.ensurePipeline();
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const work = await repos.transaction((tx) =>
    tx.crm.createDeal({
      title: "Ordinary sale",
      companyEntityId: company.entityId,
      stageId: stages[0]!.id,
    }),
  );
  const standaloneVariantStatements = () =>
    tracked.queries.filter(
      (query) =>
        /^(?:select|insert|update|delete)\b/i.test(query) &&
        /(?:from|into|update) "object_variant_/i.test(query) &&
        !/from "(crm_stages|crm_deals)"/.test(query),
    );
  expect(standaloneVariantStatements()).toEqual([]);
  tracked.queries.length = 0;
  const transition = await repos.transaction((tx) =>
    tx.crm.transitionDeal(work.result.entityId, {
      requestId: crypto.randomUUID(),
      expectedVersion: 1,
      stageId: stages[1]!.id,
      outcome: "open",
      lostReason: null,
    }),
  );
  expect(transition.result).toMatchObject({ version: 2, stageId: stages[1]!.id });
  expect(standaloneVariantStatements()).toEqual([]);
  expect(await f.db.select().from(objectVariantRecords)).toEqual([]);
});

test("Renewal defaults start at the initial stage and forbidden lifecycle edges roll back", async () => {
  const x = await renewalFixture();
  const deal = await x.a.crm.createDeal({ ...x.input, variant: undefined });
  expect(await x.selection(deal.entityId)).toMatchObject({
    variantId: x.variantId,
    stateId: x.draft,
    version: 1,
  });
  expect(
    await rejection(
      x.a.crm.transitionDeal(deal.entityId, {
        expectedVersion: 1,
        requestId: crypto.randomUUID(),
        stageId: x.final,
        outcome: "won",
        lostReason: null,
        variant: { stateId: x.renewed, expectedRevision: 1, expectedVersion: 1 },
        variantExtensions: {
          expectedSchemaVersion: 1,
          expectedVersion: 1,
          set: { [x.approval.id]: "Approved" },
        },
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
  expect((await x.a.crm.getDeal(deal.entityId)).deal).toMatchObject({
    version: 1,
    stageId: x.initial,
    outcome: "open",
    closedAt: null,
  });
  expect(
    await readObjectExtensions(ctx(), { objectKey: "deal", entityId: deal.entityId }),
  ).toMatchObject({
    values: { [x.region.id]: "EMEA" },
    version: 1,
  });
});

test("direct deal creation combines an implicit default variant with explicit extension values", async () => {
  const x = await renewalFixture();
  const input = {
    ...x.input,
    variant: undefined,
    variantExtensions: {
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [x.region.id]: "APAC", [x.approval.id]: "Approved" },
    },
  };
  const deal = await x.a.crm.createDeal(input);
  expect(await x.selection(deal.entityId)).toMatchObject({
    variantId: x.variantId,
    stateId: x.draft,
    version: 1,
  });
  expect(
    await readObjectExtensions(ctx(), { objectKey: "deal", entityId: deal.entityId }),
  ).toMatchObject({
    values: { [x.region.id]: "APAC", [x.approval.id]: "Approved" },
    version: 1,
  });
  expect((await x.a.crm.createDeal(input)).entityId).toBe(deal.entityId);
  expect(
    await rejection(
      x.a.crm.createDeal({
        ...input,
        variantExtensions: { ...input.variantExtensions, set: { [x.region.id]: "EMEA" } },
      }),
    ),
  ).toMatchObject({ name: "ConflictError" });
});

test("message-derived deals save implicit variant extensions atomically and bind replay to those values", async () => {
  const x = await renewalFixture();
  const { reply } = await contextConversation(f);
  const request = {
    organizationId: f.orgA,
    kind: "deal" as const,
    messageId: reply.id,
    requestId: crypto.randomUUID(),
    consentToRecordAudience: true as const,
    fields: {
      title: "Renewal from a message",
      companyEntityId: x.input.companyEntityId,
      stageId: x.initial,
    },
  };
  const identity = { organizationId: f.orgA, userId: "alice" };
  const options = {
    variantExtensions: {
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [x.region.id]: "APAC" },
    },
  };
  const created = await createCrmFromMessageInContext(ctx(), identity, request, options);
  expect(await x.selection(created.entityId)).toMatchObject({
    variantId: x.variantId,
    stateId: x.draft,
    version: 1,
  });
  expect(
    await readObjectExtensions(ctx(), { objectKey: "deal", entityId: created.entityId }),
  ).toMatchObject({
    values: { [x.region.id]: "APAC" },
    version: 1,
  });
  expect(await createCrmFromMessageInContext(ctx(), identity, request, options)).toEqual(created);
  expect(
    await rejection(
      createCrmFromMessageInContext(ctx(), identity, request, {
        variantExtensions: { ...options.variantExtensions, set: { [x.region.id]: "EMEA" } },
      }),
    ),
  ).toMatchObject({ name: "ConflictError" });
  expect((await f.context().messagePage([reply.id]))[0]!.links).toContainEqual(
    expect.objectContaining({ entityId: created.entityId, purpose: "source" }),
  );
  expect(
    await rejection(
      ctx().transaction(async (tx) => {
        await createCrmFromMessageInContext(
          tx,
          identity,
          {
            ...request,
            requestId: crypto.randomUUID(),
            fields: { ...request.fields, title: "Rolled back renewal" },
          },
          options,
        );
        throw new Error("Rollback the composed write");
      }),
    ),
  ).toMatchObject({ message: "Rollback the composed write" });
  expect((await x.a.crm.listDeals()).map(({ entityId }) => entityId)).toEqual([created.entityId]);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(1);
  expect((await f.context().messagePage([reply.id]))[0]!.links).toHaveLength(1);
});

test("stage retirement rejects active lifecycle mappings even without deals", async () => {
  const x = await renewalFixture();
  const stages = await x.a.crm.pipeline();
  const kept = stages.filter((stage) => stage.id !== x.final);
  expect(await rejection(x.a.crm.configureStages(kept))).toMatchObject({ name: "ConflictError" });
  expect((await x.a.crm.pipeline()).find((stage) => stage.id === x.final)?.retired).toBe(false);
  const published = await publishVariantCatalog(ctx(), dealVariantScope, 1, {
    ...x.catalog,
    lifecycles: x.catalog.lifecycles.map((lifecycle) => ({
      ...lifecycle,
      states: lifecycle.states.map((state) =>
        state.category === x.final ? { ...state, retired: true } : state,
      ),
    })),
  });
  const retired = await x.a.crm.configureStages(kept);
  expect(retired.find((stage) => stage.id === x.final)?.retired).toBe(true);
  published.catalog.variants[0]!.name = "Annual renewal";
  expect(
    (await publishVariantCatalog(ctx(), dealVariantScope, 2, published.catalog)).revision,
  ).toBe(3);
});

test("same-stage Renewal changes deliver once to the lifecycle binding, not ordinary progress watchers", async () => {
  const x = await renewalFixture();
  const subscriptions = await subscriptionFixture(f);
  const deal = await x.a.crm.createDeal(x.input);
  const watched = await subscriptions.subscribe({
    scope: "record",
    recordId: deal.entityId,
    groups: ["content"],
    instructions: "Review renewals.",
  });
  await bindObjectFields(ctx(), watched.id, {
    definitionId: "deal",
    expectedRevision: 0,
    fields: [],
    variant: {
      scopeId: dealVariantScope.scopeId,
      variantId: x.variantId,
      expectedRevision: 1,
      fromStateId: x.draft,
      toStateId: x.review,
    },
  });
  await subscriptions.subscribe({
    scope: "record",
    recordId: deal.entityId,
    groups: ["progress"],
    instructions: "Report real stage or outcome changes.",
  });
  const input = {
    expectedVersion: 1,
    requestId: crypto.randomUUID(),
    stageId: x.initial,
    outcome: "open" as const,
    lostReason: null,
    variant: { stateId: x.review, expectedRevision: 1, expectedVersion: 1 },
  };
  await x.a.crm.transitionDeal(deal.entityId, input);
  await x.a.crm.transitionDeal(deal.entityId, input);
  const items = await subscriptions.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ subscriptionId: watched.id });
  expect((await x.a.crm.getDeal(deal.entityId)).deal).toMatchObject({
    stageId: x.initial,
    outcome: "open",
    version: 2,
  });
});

test("Renewal title watches use event-time membership on the existing descriptive update", async () => {
  const x = await renewalFixture();
  const subscriptions = await subscriptionFixture(f);
  const deal = await x.a.crm.createDeal(x.input);
  const watched = await subscriptions.subscribe({
    scope: "record",
    recordId: deal.entityId,
    groups: ["content"],
    instructions: "Report renamed renewals.",
  });
  await bindObjectFields(ctx(), watched.id, {
    definitionId: "deal",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
    variant: {
      scopeId: dealVariantScope.scopeId,
      variantId: x.variantId,
      expectedRevision: 1,
    },
  });
  const input = { ...x.input, title: "Renamed annual renewal" };
  const updated = await x.a.crm.updateDeal(deal.entityId, deal.version, input);
  expect(updated).toMatchObject({ title: input.title, version: 2 });
  expect(updated).not.toHaveProperty("hasVariants");
  const unchanged = await x.a.crm.updateDeal(deal.entityId, updated.version, input);
  expect(unchanged.version).toBe(updated.version);
  const items = await subscriptions.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ subscriptionId: watched.id });
  expect(await x.selection(deal.entityId)).toMatchObject({
    variantId: x.variantId,
    stateId: x.draft,
    version: 1,
  });
  const activity = (await x.a.activity.list(deal.entityId)).items;
  expect(activity.filter((item) => item.changedFields.includes("title"))).toHaveLength(1);
  expect(activity.filter((item) => item.action === "stage_changed")).toEqual([]);
});
