import {
  type CellValue,
  columnDefinition,
  createTable,
  mutateRows,
  updateTable,
} from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import {
  dataTables,
  entityActivity,
  entities,
  idempotentRequests,
  agentWorkItems,
  organizationApps,
  tableColumns,
  tableRows,
} from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { recordActivities } from "../../activity/activity";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { deleteOwnedContainer } from "../../resources/deleted-records";
import { tablesRepository } from "../../tables/repository";
import { startTurn } from "../host/lifecycle/lifecycle";
import { matchActivities } from "./events/activity-match";
import { subscriptionEventBodies } from "./events/delivery";
import { admitSubscriptionMatches } from "./events/match";
import { boundObjectEvents } from "./events/object-match";
import { objectBindingLive } from "./object-binding-live";
import { bindObjectFields } from "./object-bindings";
import { agentObjectBindings } from "./object-bindings.schema";
import { objectDefinition } from "./object-definitions";
import { updateSubscription } from "./subscriptions";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const ready = () => new Date(Date.now() + 70_000);

async function fixture(owner = f.alice, scope: "record" | "container" | "type" = "container") {
  const x = await subscriptionFixture(f);
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const stage = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Stage",
    type: "text",
  });
  const due = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Due",
    type: "date",
  });
  const repo = tablesRepository(context(owner));
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Renewals",
      columns: [stage, due],
    }),
  );
  if (owner !== f.alice)
    await f.forActor(owner).permissions.grant({
      entityId: table.entityId,
      actorEntityId: f.alice,
      level: "view",
    });
  const subscription = await x.subscribe({
    scope,
    ...(scope === "type" ? { recordTypes: ["table_row" as const] } : { recordId: table.entityId }),
    groups: ["content"],
    instructions: "Review this renewal.",
  });
  const input = {
    definitionId: table.entityId,
    expectedRevision: 0,
    fields: [{ id: stage.id, type: "text" as const }],
    conditions: [{ fieldId: stage.id, operator: "equals" as const, value: "Review" }],
  };
  const binding = await bindObjectFields(context(), subscription.id, input);
  const create = async (value: string) =>
    repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: [{ action: "create", values: { [stage.id]: value } }],
      }),
    );
  const { rows } = await create("Draft");
  const row = rows[0]!;
  const edit = async (
    set: Record<string, CellValue>,
    actor = owner,
    version = 1,
    schemaVersion = 1,
  ) =>
    tablesRepository(context(actor)).mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: schemaVersion,
        mutations: [{ action: "update", rowId: row.entityId, expectedVersion: version, set }],
      }),
    );
  const bindingRow = async () =>
    (
      await f.db
        .select()
        .from(agentObjectBindings)
        .where(
          and(
            eq(agentObjectBindings.organizationId, f.orgA),
            eq(agentObjectBindings.subscriptionId, subscription.id),
          ),
        )
    )[0]!;
  return {
    ...x,
    repo,
    table,
    stage,
    due,
    row,
    subscription,
    input,
    binding,
    create,
    edit,
    bindingRow,
  };
}

test("the committed row audit admits one work item with its original reference; receipt replay is inert", async () => {
  const x = await fixture(f.alice, "record");
  await x.edit({ [x.stage.id]: "Review" });
  const [activity] = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, x.table.entityId), eq(entityActivity.action, "row_updated")),
    );
  const [item] = await x.items();
  expect(structuredClone(item!.sourceRef)).toMatchObject({
    source: "subscription_event",
    subscriptionId: x.subscription.id,
    revision: x.binding.subscriptionRevision,
    activityIds: [activity!.id],
  });
  expect(await x.items()).toHaveLength(1);
  const replay = {
    ...activity!,
    accessEntityId: x.table.entityId,
    responsibleActorEntityId: null,
    responsibleAgent: null,
    subscribed: true,
    schemaRevision: 1,
  };
  await x.run((db) => matchActivities(db, f.orgA, f.alice, [replay], new Set()));
  expect(await x.items()).toHaveLength(1);
  expect((await x.reload(x.subscription)).eventsMatched).toBe(1);
  expect((await x.bindingRow()).disabledReason).toBeNull();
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
  const body = (await subscriptionEventBodies(f.db, [item!])).get(item!.id)!;
  expect(body).toContain(x.row.entityId);
  expect(body).not.toContain('"Review"');
});

test("shared definition reads preserve subscription consent, options, bindings and queued work", async () => {
  const x = await fixture();
  await x.edit({ [x.stage.id]: "Review" });
  const before = {
    subscription: await x.reload(x.subscription),
    binding: await x.bindingRow(),
    items: await x.items(),
  };
  expect(before.items).toHaveLength(1);
  const definition = await objectDefinition(context(), x.table.entityId);
  expect(definition?.fields).toContainEqual({
    id: x.stage.id,
    type: "text",
    owner: f.orgA,
  });
  expect({
    subscription: await x.reload(x.subscription),
    binding: await x.bindingRow(),
    items: await x.items(),
  }).toEqual(before);
});

test("no-op and unrelated changes do not match; the watched ID survives a label change", async () => {
  const x = await fixture();
  await x.edit({ [x.stage.id]: "Draft" });
  expect(await x.items()).toEqual([]);
  const current = await x.repo.getRow(x.table.entityId, x.row.entityId);
  await x.edit({ [x.due.id]: "2027-01-01" }, f.alice, current.version);
  expect(await x.items()).toEqual([]);
  await x.repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: x.table.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...x.stage, name: "Status" }, x.due],
    }),
  );
  const after = await x.repo.getRow(x.table.entityId, x.row.entityId);
  await x.edit({ [x.stage.id]: "Review" }, f.alice, after.version, 2);
  expect(await x.items()).toHaveLength(1);
});

test("another definition with the same field ID cannot match a bound type subscription", async () => {
  const x = await fixture(f.alice, "type");
  const other = await x.repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Orders",
      columns: [x.stage],
    }),
  );
  await x.repo.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: other.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: { [x.stage.id]: "Review" } }],
    }),
  );
  expect(await x.items()).toEqual([]);
  await x.edit({ [x.stage.id]: "Review" });
  expect(await x.items()).toHaveLength(1);
});

test.each(["soft", "physical"] as const)(
  "%s deletion retires field work without broad fallback or stale delivery",
  async (kind) => {
    const x = await fixture(f.alice, "type");
    const other = await x.repo.create(
      createTable.parse({
        requestId: crypto.randomUUID(),
        name: "Orders",
        columns: [x.stage],
      }),
    );
    await x.edit({ [x.stage.id]: "Review" });
    const [item] = await x.items();
    expect(item).toBeDefined();
    if (kind === "soft") {
      await x.run((db) =>
        deleteOwnedContainer(
          new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }),
          x.table.entityId,
        ),
      );
      expect((await x.bindingRow()).disabledReason).not.toBeNull();
      // Trusted restoration must not restore consent, even before any claim or delivery observes deletion.
      await f.db
        .update(entities)
        .set({ deletedAt: null })
        .where(
          and(eq(entities.organizationId, f.orgA), eq(entities.accessEntityId, x.table.entityId)),
        );
      await x.edit({ [x.stage.id]: "Draft" }, f.alice, 2);
      await x.edit({ [x.stage.id]: "Review" }, f.alice, 3);
    } else {
      await x.repo.delete(x.table.entityId);
    }
    const body = (await subscriptionEventBodies(f.db, [item!])).get(item!.id)!;
    expect(body).toContain("no longer authorized");
    expect(body).not.toContain(x.row.entityId);
    await x.repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: other.entityId,
        expectedSchemaVersion: 1,
        mutations: [{ action: "create", values: { [x.stage.id]: "Review" } }],
      }),
    );
    expect((await x.reload(x.subscription)).eventsMatched).toBe(1);
    expect(await x.items()).toHaveLength(1);
    expect((await x.bindingRow()).definitionId).toBe(x.table.entityId);
    expect((await x.bindingRow()).disabledReason).not.toBeNull();
    expect(await x.claim({}, ready())).toEqual([]);
  },
);

test("creation has one canonical activity despite the row-created activity and table audit", async () => {
  const x = await fixture();
  const result = await x.create("Review");
  const [item] = await x.items();
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.relatedEntityId, result.rows[0]!.entityId),
        eq(entityActivity.action, "row_created"),
      ),
    );
  expect(item!.sourceRef).toMatchObject({ activityIds: [audit!.id] });
  expect((await x.reload(x.subscription)).eventsMatched).toBe(1);
});

test("a new binding revision cannot replay a change that predates its authorization", async () => {
  const x = await fixture();
  const [old] = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.relatedEntityId, x.row.entityId),
        eq(entityActivity.action, "row_created"),
      ),
    );
  await bindObjectFields(context(), x.subscription.id, {
    ...x.input,
    expectedRevision: 1,
    conditions: [{ fieldId: x.stage.id, operator: "equals", value: "Draft" }],
  });
  await x.run((db) =>
    matchActivities(
      db,
      f.orgA,
      f.alice,
      [
        {
          ...old!,
          schemaRevision: 1,
          accessEntityId: x.table.entityId,
          responsibleActorEntityId: null,
          responsibleAgent: null,
          subscribed: true,
        },
      ],
      new Set(),
    ),
  );
  expect(await x.items()).toEqual([]);
  expect((await x.reload(x.subscription)).eventsMatched).toBe(0);
});

test("a failed transaction rolls back the row, audit, receipt and admitted work", async () => {
  const x = await fixture();
  const before = await f.db.select({ id: entityActivity.id }).from(entityActivity);
  const error = await rejection(
    x.run(async (db) => {
      await tablesRepository(
        new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }),
      ).mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: x.table.entityId,
          expectedSchemaVersion: 1,
          mutations: [
            {
              action: "update",
              rowId: x.row.entityId,
              expectedVersion: 1,
              set: { [x.stage.id]: "Review" },
            },
          ],
        }),
      );
      expect(
        await db
          .select()
          .from(agentWorkItems)
          .where(eq(agentWorkItems.userAgentId, x.agent.agentId)),
      ).toHaveLength(1);
      throw new Error("Rollback after admission");
    }),
  );
  expect(error.message).toBe("Rollback after admission");
  expect(await x.items()).toEqual([]);
  expect(
    await f.db
      .select()
      .from(idempotentRequests)
      .where(
        and(
          eq(idempotentRequests.actorEntityId, x.agent.actorId),
          eq(idempotentRequests.operation, "admit_subscription_activity"),
        ),
      ),
  ).toEqual([]);
  expect(await f.db.select({ id: entityActivity.id }).from(entityActivity)).toEqual(before);
  expect((await x.repo.getRow(x.table.entityId, x.row.entityId)).values[x.stage.id]).toBe("Draft");
  await x.edit({ [x.stage.id]: "Review" });
  expect(await x.items()).toHaveLength(1);
});

test("owner authorization and typed predicates are required for internal provisioning", async () => {
  const x = await fixture();
  expect(
    await rejection(
      bindObjectFields(context(f.bob), x.subscription.id, { ...x.input, expectedRevision: 1 }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bindObjectFields(context(), x.subscription.id, x.input))).toBeInstanceOf(
    ConflictError,
  );
  expect(
    await rejection(
      bindObjectFields(context(), x.subscription.id, {
        ...x.input,
        expectedRevision: 1,
        conditions: [{ fieldId: x.stage.id, operator: "equals", value: true }],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const foreign = new RepositoryContext(f.db, {
    organizationId: f.orgB,
    actorEntityId: f.outsider,
  });
  expect(await rejection(bindObjectFields(foreign, x.subscription.id, x.input))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      f.db.insert(agentObjectBindings).values({
        ...x.binding,
        organizationId: f.orgB,
        subscriptionId: x.subscription.id,
      }),
    ),
  ).toBeDefined();
});

test("competing binding revisions cannot both replace owner consent", async () => {
  const x = await fixture();
  const results = await Promise.allSettled([
    bindObjectFields(context(), x.subscription.id, { ...x.input, expectedRevision: 1 }),
    bindObjectFields(context(), x.subscription.id, {
      ...x.input,
      expectedRevision: 1,
      conditions: [],
    }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const failed = results.find((result) => result.status === "rejected");
  expect(failed?.status === "rejected" && failed.reason).toBeInstanceOf(ConflictError);
  expect((await x.bindingRow()).revision).toBe(2);
  expect((await x.reload(x.subscription)).revision).toBe(x.binding.subscriptionRevision + 1);
});

test("an agent's own writes do not wake it", async () => {
  const x = await fixture();
  await x.edit({ [x.stage.id]: "Review" }, x.agent.actorId);
  expect(await x.items()).toEqual([]);
});

test("a type-wide title binding skips private tasks without retiring readable work", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Private" });
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Watch task titles.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  await bob.tasks.update(task.entityId, { title: "Still private" });
  expect(await x.items()).toEqual([]);
  const [current] = await f.db
    .select()
    .from(agentObjectBindings)
    .where(eq(agentObjectBindings.subscriptionId, subscription.id));
  expect(current!.disabledReason).toBeNull();
  await x.alice.tasks.update(x.task.entityId, { title: "Readable" });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id }),
  ]);
  const event = (entityId: string) => ({
    id: crypto.randomUUID(),
    createdAt: new Date(binding.activatedAt.getTime() + 1),
    entityId,
    entityType: "task" as const,
    action: "title_changed" as const,
    changedFields: [],
    accessEntityId: null,
    responsibleActorEntityId: null,
  });
  const readable = event(x.task.entityId);
  expect(
    await boundObjectEvents(
      f.db,
      await x.reload(subscription),
      binding,
      [event(task.entityId), readable],
      new Set(),
    ),
  ).toEqual([{ activityId: readable.id, entityId: x.task.entityId, entityType: "task" }]);
});

test("an exact record binding stays disabled after observed owner access loss", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Shared then private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Task" });
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["content"],
    instructions: "Watch this task.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  await bob.tasks.update(task.entityId, { title: "Private" });
  const [binding] = await f.db
    .select()
    .from(agentObjectBindings)
    .where(eq(agentObjectBindings.subscriptionId, subscription.id));
  expect(binding!.disabledReason).toBe("owner_access_lost");
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  await bob.tasks.update(task.entityId, { title: "Restored" });
  expect(await x.items()).toEqual([]);
});

test("a row response cannot echo A to B to A, but a distinct row can satisfy A's watch", async () => {
  const x = await fixture();
  const other = (await x.create("Draft")).rows[0]!;
  const writer = await x.sibling("Row reviewer");
  const subscription = await x.subscribe(
    {
      scope: "container",
      recordId: x.table.entityId,
      groups: ["content"],
      instructions: "Review the changed row.",
    },
    "owner",
    { ...x.agentRef, userAgentId: writer.agentId, agentActorEntityId: writer.actorId },
  );
  await bindObjectFields(context(), subscription.id, {
    ...x.input,
    conditions: [],
  });
  const audit = (entityId: string, before: string, after: string) => ({
    entityId: x.table.entityId,
    relatedEntityId: entityId,
    action: "row_updated" as const,
    changes: { before: { [x.stage.id]: before }, after: { [x.stage.id]: after } },
  });
  const [source] = await x.run((db) =>
    recordActivities(
      new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: x.agent.actorId }),
      [audit(x.row.entityId, "Draft", "Review")],
    ),
  );
  await x.run(async (db) =>
    admitSubscriptionMatches(db, f.orgA, [
      {
        subscription: await x.reload(subscription),
        events: [
          {
            activityId: source!.id,
            entityId: x.row.entityId,
            entityType: "table_row",
          },
        ],
      },
    ]),
  );
  const [claimed] = await x.claim({}, ready());
  expect(claimed!.turn.userAgentId).toBe(writer.agentId);
  const response = await x.run((db) =>
    recordActivities(
      new RepositoryContext(db, {
        organizationId: f.orgA,
        actorEntityId: writer.actorId,
        turnId: claimed!.turn.id,
      }),
      [audit(x.row.entityId, "Draft", "Review"), audit(other.entityId, "Draft", "Review")],
    ),
  );
  const heard = (await x.items()).filter((item) => item.userAgentId === x.agent.agentId);
  expect(heard.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ activityIds: [response[1]!.id] }),
  ]);
  const upstream = (await x.items()).find((item) => item.userAgentId === writer.agentId)!;
  expect(upstream.sourceRef).toMatchObject({ activityIds: [source!.id] });
});

test("access lost after admission blocks claim and delivery, even if the subscription remains active", async () => {
  const x = await fixture(f.bob);
  await x.edit({ [x.stage.id]: "Review" });
  const [item] = await x.items();
  expect(item).toBeDefined();
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: x.table.entityId, actorEntityId: f.alice });
  expect(await x.claim({}, ready())).toEqual([]);
  expect((await x.bindingRow()).disabledReason).toBe("authorization_lost");
  const body = (await subscriptionEventBodies(f.db, [item!])).get(item!.id)!;
  expect(body).not.toContain(x.row.entityId);
  expect(body).toContain("no longer authorized");
  await x.edit({ [x.stage.id]: "Draft" }, f.bob, 2);
  await x.edit({ [x.stage.id]: "Review" }, f.bob, 3);
  expect((await x.bindingRow()).disabledReason).toBe("authorization_lost");
  await f.forActor(f.bob).permissions.grant({
    entityId: x.table.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  expect(await x.claim({}, ready())).toEqual([]);
});

test("rule replacement after claim prevents execution of the old revision", async () => {
  const x = await fixture();
  await x.edit({ [x.stage.id]: "Review" });
  const [claimed] = await x.claim({}, ready());
  expect(claimed).toBeDefined();
  await bindObjectFields(context(), x.subscription.id, {
    ...x.input,
    expectedRevision: 1,
    conditions: [],
  });
  const outcome = await x.run((db) =>
    startTurn(db, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }, ready()),
  );
  expect(outcome.status).not.toBe("running");
  expect((await x.bindingRow()).revision).toBe(2);
});

test("disabling Tables blocks already-admitted field work at claim", async () => {
  const x = await fixture();
  await x.edit({ [x.stage.id]: "Review" });
  expect(await x.items()).toHaveLength(1);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await x.claim({}, ready())).toEqual([]);
  expect((await x.bindingRow()).disabledReason).toBe("authorization_lost");
});

test("an incompatible definition edit disables the binding without a broad fallback", async () => {
  const x = await fixture();
  // Public Tables refuses retyping. Simulate a trusted internal definition replacement.
  await f.db.transaction(async (db) => {
    await db
      .update(tableColumns)
      .set({
        definition: columnDefinition.parse({
          id: x.stage.id,
          name: "Stage",
          type: "number",
        }),
      })
      .where(
        and(eq(tableColumns.tableEntityId, x.table.entityId), eq(tableColumns.id, x.stage.id)),
      );
    await db
      .update(dataTables)
      .set({ schemaVersion: 2 })
      .where(eq(dataTables.entityId, x.table.entityId));
    await db.update(tableRows).set({ values: {} }).where(eq(tableRows.entityId, x.row.entityId));
  });
  const current = await x.repo.getRow(x.table.entityId, x.row.entityId);
  await x.edit({ [x.due.id]: "2027-02-01" }, f.alice, current.version, 2);
  expect(await x.items()).toEqual([]);
  expect((await x.bindingRow()).disabledReason).toBe("incompatible_definition");
});

test("editing the consenting subscription invalidates the binding instead of widening it", async () => {
  const x = await fixture();
  await x.run(async (db) =>
    updateSubscription(db, await x.reload(x.subscription), { instructions: "Changed" }, "owner"),
  );
  await x.edit({ [x.stage.id]: "Review" });
  expect(await x.items()).toEqual([]);
  expect((await x.bindingRow()).disabledReason).toBe("subscription_authorization_changed");
});

test("a responsibility wake covers the canonical object audit of the same row", async () => {
  const x = await fixture();
  // The existing responsibility path reports the row it already woke. No second runner is used.
  const event = {
    createdAt: new Date(x.binding.activatedAt.getTime() + 1),
    id: crypto.randomUUID(),
    entityId: x.table.entityId,
    entityType: "table" as const,
    action: "row_updated" as const,
    relatedEntityId: x.row.entityId,
    schemaRevision: 1,
    changedFields: [],
    changes: { before: { [x.stage.id]: "Draft" }, after: { [x.stage.id]: "Review" } },
    accessEntityId: x.table.entityId,
    responsibleActorEntityId: null,
  };
  const current = await x.reload(x.subscription);
  expect(await boundObjectEvents(f.db, current, x.binding, [event], new Set())).toHaveLength(1);
  expect(
    await boundObjectEvents(
      f.db,
      current,
      x.binding,
      [event],
      new Set([`${x.agent.agentId}:record:${x.row.entityId}`]),
    ),
  ).toEqual([]);
  expect(await x.items()).toEqual([]);
});

test("native company changed-field watches use the same subscription path", async () => {
  const x = await subscriptionFixture(f);
  const company = await x.alice.companies.createCompany({ name: "Acme", summary: "" });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: company.entityId,
    groups: ["content"],
    instructions: "Review company changes.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "company",
    expectedRevision: 0,
    fields: [{ id: "domain", type: "text" }],
  });
  await x.alice.companies.updateCompany(company.entityId, {
    name: "Acme",
    domain: "example.com",
    summary: "",
  });
  const [item] = await x.items();
  expect(item!.sourceRef).toMatchObject({
    source: "subscription_event",
    subscriptionId: subscription.id,
  });
  expect(await x.items()).toHaveLength(1);
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test("native task action fields honor the existing owner filter and shared definition", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Watch the task title.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Revised" });
  const [item] = await x.items();
  expect(await x.items()).toHaveLength(1);
  expect(item!.sourceRef).toMatchObject({
    source: "subscription_event",
    subscriptionId: subscription.id,
  });
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test("a Company extension uses its authorized shared definition and typed option condition", async () => {
  const x = await subscriptionFixture(f);
  const fieldId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const review = crypto.randomUUID();
  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "renewal-review",
    expectedSchemaVersion: 0,
    fields: [
      {
        id: fieldId,
        name: "Stage",
        type: "select",
        options: [
          { id: draft, name: "Draft" },
          { id: review, name: "Review" },
        ],
      },
    ],
  });
  const company = await x.alice.companies.createCompany({ name: "Acme", summary: "" });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: company.entityId,
    groups: ["content"],
    instructions: "Review the renewal.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: "company",
    expectedRevision: 0,
    fields: [{ id: fieldId, type: "select" }],
    conditions: [{ fieldId, operator: "equals", value: review }],
  });
  expect(binding.fields).toEqual([{ id: fieldId, type: "select", owner: "renewal-review" }]);
  await patchObjectExtensions(context(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [fieldId]: draft },
  });
  expect(await x.items()).toEqual([]);
  await patchObjectExtensions(context(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [fieldId]: review },
  });
  const [event] = await f.db
    .select()
    .from(entityActivity)
    .where(and(eq(entityActivity.entityId, company.entityId), eq(entityActivity.action, "updated")))
    .orderBy(entityActivity.id);
  const [item] = await x.items();
  expect(await x.items()).toHaveLength(1);
  expect(item!.sourceRef.source).toBe("subscription_event");
  if (item!.sourceRef.source !== "subscription_event") throw new Error("Missing matched work");
  const [source] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.id, item!.sourceRef.activityIds[0]!));
  expect(source!.changes).toEqual({ before: { [fieldId]: draft }, after: { [fieldId]: review } });
  expect(source!.id).not.toBe(event!.id);
});
