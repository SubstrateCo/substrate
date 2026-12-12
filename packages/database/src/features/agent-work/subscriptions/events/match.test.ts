import { subscriptionLimits } from "@substrate/contracts/agent-work";

import { RepositoryContext } from "../../../../core/repository-context";
import {
  agentSubscriptions,
  agentWorkItems,
  entityActivity,
  entities,
  organizationApps,
  userAgents,
} from "../../../../schema";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { recordActivities } from "../../../activity/activity";
import { updateSubscription } from "../subscriptions";
import { admitSubscriptionMatches, groupMatches, matchActivities } from "./match";
import { expect, test } from "bun:test";
import { and, desc, eq } from "drizzle-orm";

const f = setupDatabase();

async function lastActivity(entityId: string, actorEntityId: string) {
  const [row] = await f.db
    .select({ id: entityActivity.id })
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, entityId), eq(entityActivity.actorEntityId, actorEntityId)),
    )
    .orderBy(desc(entityActivity.createdAt), desc(entityActivity.id))
    .limit(1);
  return row!.id;
}

async function shareWithBob(x: Awaited<ReturnType<typeof subscriptionFixture>>) {
  await x.alice.permissions.grant({
    entityId: x.project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
}

test("an agent never hears its own changes, and other agents' only when its owner includes them", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the launch task.",
  });
  await f.forActor(x.agent.actorId).tasks.update(x.task.entityId, { title: "By the agent" });
  const other = await ownedAgent(f, "bob", "Other");
  await f.forActor(other.actorId).tasks.update(x.task.entityId, { title: "By another agent" });
  expect(await x.items()).toEqual([]);

  await x.run((tx) => updateSubscription(tx, subscription, { includeAgents: true }, "owner"));
  await f.forActor(other.actorId).tasks.update(x.task.entityId, { title: "Again" });
  const heard = await lastActivity(x.task.entityId, other.actorId);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    {
      source: "subscription_event",
      subscriptionId: subscription.id,
      activityIds: [heard],
      messageIds: [],
      more: 0,
    },
  ]);
});

test("an agent-to-agent chain stops past three hops, and a person's event starts at none", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the launch task.",
  });
  await x.run((tx) => updateSubscription(tx, subscription, { includeAgents: true }, "owner"));
  const writer = await x.sibling("Writer");
  const watched = await x.subscribe(
    { scope: "record", recordId: x.project.entityId, instructions: "Watch the project." },
    "owner",
    {
      organizationId: f.orgA,
      userAgentId: writer.agentId,
      agentActorEntityId: writer.actorId,
      ownerUserId: "alice",
    },
  );
  await x.run((tx) =>
    admitSubscriptionMatches(
      tx,
      f.orgA,
      [
        {
          subscription: watched,
          events: [{ activityId: crypto.randomUUID(), entityId: x.project.entityId }],
        },
      ],
      new Date(),
      subscriptionLimits.agentHops,
    ),
  );
  const [claimed] = await x.claim({}, new Date(Date.now() + 70_000));
  const turnId = claimed!.turn.id;
  const writeInTurn = () =>
    x.run((tx) =>
      recordActivities(
        new RepositoryContext(tx, {
          organizationId: f.orgA,
          actorEntityId: writer.actorId,
          turnId,
        }),
        [{ entityId: x.task.entityId, action: "title_changed" }],
      ),
    );
  const heard = async () =>
    (await x.items()).filter((item) => item.userAgentId === x.agent.agentId);

  await writeInTurn();
  expect(await heard()).toEqual([]);
  expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 0, eventsSkipped: 1 });

  await f.forActor(f.alice).tasks.update(x.task.entityId, { title: "By a person" });
  expect((await heard()).map((item) => item.agentHops)).toEqual([0]);

  await f.db
    .update(agentWorkItems)
    .set({ agentHops: subscriptionLimits.agentHops - 1 })
    .where(eq(agentWorkItems.turnId, turnId));
  await writeInTurn();
  expect((await heard()).map((item) => item.agentHops)).toEqual([subscriptionLimits.agentHops]);
});

test("a legacy assignment event wakes the agent once, through its record event", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the launch task.",
  });
  await f.db
    .update(entities)
    .set({ responsibleActorEntityId: x.agent.actorId })
    .where(eq(entities.entityId, x.task.entityId));
  await x.run((tx) =>
    recordActivities(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      [{ entityId: x.task.entityId, action: "assignee_changed" }],
    ),
  );
  const recordEvents = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.source, "record_event"));
  expect(recordEvents).toHaveLength(1);
  expect(await x.items()).toEqual([]);

  await f.forActor(f.bob).tasks.update(x.task.entityId, { title: "Ship it" });
  const heard = await lastActivity(x.task.entityId, f.bob);
  const items = await x.items();
  expect(
    items.find(
      (item) =>
        item.sourceRef.source === "subscription_event" &&
        item.sourceRef.subscriptionId === subscription.id,
    )?.sourceRef,
  ).toMatchObject({ activityIds: [heard] });
});

test("existing agent assignments keep one system subscription, which hears others' changes", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  const second = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Second",
  });
  for (const entityId of [x.task.entityId, second.entityId]) {
    await f.db
      .update(entities)
      .set({ responsibleActorEntityId: x.agent.actorId })
      .where(eq(entities.entityId, entityId));
    await x.run((tx) =>
      recordActivities(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
        [{ entityId, action: "assignee_changed" }],
      ),
    );
  }
  const system = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.userAgentId, x.agent.agentId));
  expect(system).toEqual([
    expect.objectContaining({ scope: "responsible", createdBy: "system", status: "active" }),
  ]);
  expect(await x.items()).toEqual([]);

  await f.forActor(f.bob).tasks.update(second.entityId, { priority: "high" });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({
      subscriptionId: system[0]!.id,
      activityIds: [await lastActivity(second.entityId, f.bob)],
    }),
  ]);
});

test("events on records the owner cannot read do not match", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  const bob = f.forActor(f.bob);
  const hidden = await bob.projects.create({ name: "Bob's own" });
  const hiddenTask = await bob.tasks.create({ projectEntityId: hidden.entityId, title: "Private" });
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    instructions: "Watch every task.",
  });
  await bob.tasks.update(hiddenTask.entityId, { title: "Still private" });
  expect(await x.items()).toEqual([]);

  await bob.tasks.update(x.task.entityId, { title: "Visible" });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({
      subscriptionId: subscription.id,
      activityIds: [await lastActivity(x.task.entityId, f.bob)],
    }),
  ]);
  expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 1, eventsSkipped: 0 });
});

test("a record whose app is off, or a disabled agent, matches nothing", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "Watch it." });
  const event = {
    id: crypto.randomUUID(),
    entityId: x.task.entityId,
    entityType: "task" as const,
    action: "title_changed" as const,
    changedFields: [],
    accessEntityId: x.project.entityId,
    responsibleActorEntityId: null,
    responsibleAgent: null,
    subscribed: true,
  };
  const match = () => x.run((tx) => matchActivities(tx, f.orgA, f.bob, [event], new Set()));

  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tasks"));
  await match();
  await f.db
    .update(organizationApps)
    .set({ enabled: true })
    .where(eq(organizationApps.appId, "tasks"));
  expect(await x.items()).toEqual([]);

  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  await match();
  expect(await x.items()).toEqual([]);

  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, x.agent.agentId));
  await match();
  expect(await x.items()).toHaveLength(1);
});

test("overlapping watches deliver the same instruction once and preserve a distinct goal", async () => {
  const x = await subscriptionFixture(f);
  const instructions = "Summarize the change.";
  await x.subscribe({ scope: "container", recordId: x.task.entityId, instructions });
  const narrow = await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions });
  const other = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    instructions: "Check the deadline.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "New title" });
  expect(
    (await x.items())
      .flatMap(({ sourceRef }) =>
        sourceRef.source === "subscription_event" ? [sourceRef.subscriptionId] : [],
      )
      .sort(),
  ).toEqual([narrow.id, other.id].sort());
});

test("a container subscription hears only the event groups it chose, and a paused one nothing", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  const subscription = await x.subscribe({
    scope: "container",
    recordId: x.task.entityId,
    groups: ["progress"],
    instructions: "Tell me when work moves.",
  });
  expect(subscription.scopeEntityId).toBe(x.project.entityId);
  const bob = f.forActor(f.bob);
  await bob.tasks.update(x.task.entityId, { title: "Renamed" });
  expect(await x.items()).toEqual([]);
  await bob.tasks.update(x.task.entityId, { status: "in_progress" });
  expect(await x.items()).toHaveLength(1);

  await x.run((tx) => updateSubscription(tx, subscription, { paused: true }, "owner"));
  expect((await x.items()).map((item) => item.status)).toEqual(["dropped"]);
  await bob.tasks.update(x.task.entityId, { status: "in_review" });
  expect(await x.items()).toHaveLength(1);
});

test("a write that no subscription covers costs no extra query", async () => {
  const x = await subscriptionFixture(f);
  const other = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Other" });
  const tracked = recordQueries();
  const ctx = new RepositoryContext(tracked.db, { organizationId: f.orgA, actorEntityId: f.alice });
  await recordActivities(ctx, [{ entityId: other.entityId, action: "updated" }]);
  const unsubscribed = tracked.queries.length;
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "Watch." });
  tracked.queries.length = 0;
  await recordActivities(ctx, [{ entityId: other.entityId, action: "updated" }]);
  expect(tracked.queries.length).toBe(unsubscribed);
  expect(await x.items()).toEqual([]);
});

test("a changed-field filter matches a task field change, whose event stores no changed fields", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Tell me when the task is renamed.",
  });
  const bob = f.forActor(f.bob);
  await bob.tasks.update(x.task.entityId, { priority: "high" });
  expect(await x.items()).toEqual([]);
  await bob.tasks.update(x.task.entityId, { title: "Ship it" });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({
      subscriptionId: subscription.id,
      activityIds: [await lastActivity(x.task.entityId, f.bob)],
    }),
  ]);
});

test("a changed-field filter narrows content events only", () => {
  const subscription = {
    scope: "record" as const,
    scopeEntityId: null,
    entityTypes: [],
    agentActorEntityId: "agent",
    groups: ["content" as const, "progress" as const],
    changedFields: ["amount" as const],
    includeAgents: false,
  };
  expect(groupMatches(subscription, "content", ["amount", "stage"])).toBe(true);
  expect(groupMatches(subscription, "content", ["name"])).toBe(false);
  expect(groupMatches(subscription, "progress", [])).toBe(true);
  expect(groupMatches(subscription, "related", [])).toBe(false);
  expect(groupMatches(subscription, null, [])).toBe(false);
});
