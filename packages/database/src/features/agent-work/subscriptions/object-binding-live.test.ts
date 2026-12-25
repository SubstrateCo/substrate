import { organizationApps } from "../../../core/apps/schema";
import { objectExtensionSchemas } from "../../../core/objects/extensions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { changeObjectFieldAvailability } from "../../objects/field-availability";
import { startTurn } from "../host/lifecycle/lifecycle";
import { agentWorkItems } from "../queue/work-items.schema";
import { subscriptionEventBodies } from "./events/delivery";
import { objectBindingLive } from "./object-binding-live";
import { bindObjectFields } from "./object-bindings";
import { agentObjectBindings } from "./object-bindings.schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ready = () => new Date(Date.now() + 70_000);

test.each(["claim", "start"] as const)(
  "%s rejects queued work when the watched field is retired but its definition remains",
  async (phase) => {
    const x = await subscriptionFixture(f);
    const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
    const fieldId = phase === "claim" ? "description" : crypto.randomUUID();
    if (phase === "start")
      await provisionExtensionFields(ctx, {
        objectKey: "task",
        owner: "workspace",
        expectedSchemaVersion: 0,
        fields: [{ id: fieldId, type: "text", name: "Review", multiline: false }],
      });
    const subscription = await x.subscribe({
      scope: "record",
      recordId: x.task.entityId,
      groups: ["content"],
      instructions: "Review changes.",
    });
    await bindObjectFields(ctx, subscription.id, {
      definitionId: "task",
      expectedRevision: 0,
      fields: [{ id: fieldId, type: "text" }],
      conditions: phase === "claim" ? [] : [{ fieldId, operator: "equals", value: "Queued" }],
    });
    if (phase === "claim") await x.alice.tasks.update(x.task.entityId, { description: "Queued" });
    else
      await patchObjectExtensions(ctx, {
        objectKey: "task",
        entityId: x.task.entityId,
        expectedSchemaVersion: 1,
        expectedVersion: 0,
        set: { [fieldId]: "Queued" },
      });
    const items = await x.items();
    expect(items).toHaveLength(1);
    await changeObjectFieldAvailability(ctx, {
      objectKey: "task",
      fieldId: "priority",
      action: "retire",
      expectedSchemaVersion: 1,
    });
    const body = async () => (await subscriptionEventBodies(f.db, items)).get(items[0]!.id);
    expect(await body()).toContain(x.task.entityId);
    const [assigned] = phase === "start" ? await x.claim({}, ready()) : [];
    if (phase === "start") expect(assigned).toBeDefined();
    // Simulate stale queued work independently of the command's active-watch guard.
    await f.db
      .update(objectExtensionSchemas)
      .set({ retiredFieldIds: ["priority", fieldId], revision: 3 })
      .where(
        and(
          eq(objectExtensionSchemas.organizationId, f.orgA),
          eq(objectExtensionSchemas.objectKey, "task"),
        ),
      );
    expect(await body()).toContain("no longer authorized");
    if (phase === "claim") expect(await x.claim({}, ready())).toEqual([]);
    else {
      const started = await x.run((db) =>
        startTurn(db, x.identity, assigned!.turn.id, { attempt: 1, droppedItemIds: [] }, ready()),
      );
      expect(started.status).not.toBe("running");
    }
  },
);

test.each([
  ["claim", true],
  ["start", true],
  ["claim", false],
  ["start", false],
] as const)(
  "%s preserves a type watch after source revocation (readable queued source: %s)",
  async (phase, queuedY) => {
    const x = await subscriptionFixture(f);
    const bob = f.forActor(f.bob);
    const project = await bob.projects.create({ name: "Shared X" });
    const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "X" });
    await bob.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.alice,
      level: "view",
    });
    const subscription = await x.subscribe({
      scope: "type",
      recordTypes: ["task"],
      groups: ["content"],
      instructions: "Review task titles.",
    });
    await bindObjectFields(
      new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
      subscription.id,
      { definitionId: "task", expectedRevision: 0, fields: [{ id: "title", type: "text" }] },
    );
    await bob.tasks.update(task.entityId, { title: "Changed X" });
    if (queuedY) await x.alice.tasks.update(x.task.entityId, { title: "Changed Y" });
    const items = await x.items();
    expect(items).toHaveLength(1);
    const [item] = items;
    if (item!.sourceRef.source !== "subscription_event") throw new Error("Expected event work.");
    expect(item!.sourceRef.activityIds).toHaveLength(queuedY ? 2 : 1);
    const [assigned] = phase === "start" ? await x.claim({}, ready()) : [];
    if (phase === "start") expect(assigned).toBeDefined();
    await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });

    const check = f.db
      .select({
        live: objectBindingLive(
          agentWorkItems.organizationId,
          agentWorkItems.agentActorEntityId,
          agentWorkItems.sourceRef,
        ),
      })
      .from(agentWorkItems)
      .where(eq(agentWorkItems.id, item!.id));
    const [live] = await check;
    expect(live!.live).toBe(queuedY);
    const catalogs = check
      .toSQL()
      .params.filter((value) => String(value).includes('"valueConditions"'));
    expect(catalogs).toHaveLength(1);
    const bodies = await subscriptionEventBodies(f.db, items);
    if (queuedY) expect(bodies.get(item!.id)).toContain(x.task.entityId);
    else expect(bodies.get(item!.id)).toContain("no longer authorized");
    expect(bodies.get(item!.id)).not.toContain(task.entityId);
    if (phase === "claim") {
      expect(await x.claim({}, ready())).toHaveLength(queuedY ? 1 : 0);
    } else {
      const started = await x.run((db) =>
        startTurn(db, x.identity, assigned!.turn.id, { attempt: 1, droppedItemIds: [] }, ready()),
      );
      if (queuedY) expect(started.status).toBe("running");
      else expect(started.status).not.toBe("running");
    }
    const [binding] = await f.db
      .select()
      .from(agentObjectBindings)
      .where(eq(agentObjectBindings.subscriptionId, subscription.id));
    expect(binding!.disabledReason).toBeNull();
    expect(await x.reload(subscription)).toMatchObject({
      status: "active",
      revision: binding!.subscriptionRevision,
    });
    const after = await subscriptionEventBodies(f.db, items);
    if (queuedY) expect(after.get(item!.id)).toContain(x.task.entityId);
    else expect(after.get(item!.id)).toContain("no longer authorized");
    expect(after.get(item!.id)).not.toContain(task.entityId);

    const matched = (await x.reload(subscription)).eventsMatched;
    await x.alice.tasks.update(x.task.entityId, { title: "Future Y" });
    expect((await x.reload(subscription)).eventsMatched).toBe(matched + 1);
    const future = (await x.items()).at(-1)!;
    expect((await subscriptionEventBodies(f.db, [future])).get(future.id)).toContain(
      x.task.entityId,
    );
  },
);

test("a globally disabled app still retires a type-wide binding at claim", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Review task titles.",
  });
  await bindObjectFields(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    subscription.id,
    { definitionId: "task", expectedRevision: 0, fields: [{ id: "title", type: "text" }] },
  );
  await x.alice.tasks.update(x.task.entityId, { title: "Queued" });
  expect(await x.items()).toHaveLength(1);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect(await x.claim({}, ready())).toEqual([]);
  const [binding] = await f.db
    .select()
    .from(agentObjectBindings)
    .where(eq(agentObjectBindings.subscriptionId, subscription.id));
  expect(binding!.disabledReason).toBe("authorization_lost");
});
