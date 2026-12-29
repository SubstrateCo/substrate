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
import { subscribedAssistant } from "../../../external-assistants/subscriptions/test-support";
import { ensureResponsibleSubscription, updateSubscription } from "../subscriptions";
import { matchActivities } from "./activity-match";
import { admitSubscriptionMatches, groupMatches } from "./match";
import { expect, test } from "bun:test";
import { and, desc, eq } from "drizzle-orm";

const f = setupDatabase();

for (const source of ["activity", "comment"] as const) {
  test(`a ${source} source resolves writer provenance before admitting subscription work`, async () => {
    const x = await subscriptionFixture(f);
    const subscription = await x.subscribe({
      scope: "record",
      recordId: x.task.entityId,
      instructions: "Watch the launch task.",
    });
    const writer = await x.sibling("Writer");
    const eventId = crypto.randomUUID();
    const events = [
      {
        entityId: x.task.entityId,
        ...(source === "activity" ? { activityId: eventId } : { messageId: eventId }),
      },
    ];
    await x.run((db) =>
      admitSubscriptionMatches(db, f.orgA, [{ subscription, events }], undefined, {
        writer: { kind: "agent", actorEntityId: writer.actorId },
      }),
    );
    expect(await x.items()).toEqual([]);
    expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 0, eventsSkipped: 0 });

    await x.run((db) =>
      admitSubscriptionMatches(db, f.orgA, [{ subscription, events }], undefined, {
        writer: { kind: "human", actorEntityId: f.alice },
      }),
    );
    expect((await x.items()).map((item) => item.sourceRef)).toEqual([
      expect.objectContaining({
        subscriptionId: subscription.id,
        activityIds: source === "activity" ? [eventId] : [],
        messageIds: source === "comment" ? [eventId] : [],
      }),
    ]);
    expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 1, eventsSkipped: 0 });
  });
}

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

test("self changes and unanchored peer changes do not start work", async () => {
  const x = await subscriptionFixture(f);
  await shareWithBob(x);
  await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the launch task.",
  });
  await f.forActor(x.agent.actorId).tasks.update(x.task.entityId, { title: "By the agent" });
  const other = await ownedAgent(f, "bob", "Other");
  await f.forActor(other.actorId).tasks.update(x.task.entityId, { title: "By another agent" });
  expect(await x.items()).toEqual([]);
});

test("an ordinary watch hears agents within the hop limit, and a person's event starts at none", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Watch the launch task.",
  });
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
    admitSubscriptionMatches(tx, f.orgA, [
      {
        subscription: watched,
        events: [{ activityId: crypto.randomUUID(), entityId: x.project.entityId }],
      },
    ]),
  );
  const [claimed] = await x.claim({}, new Date(Date.now() + 70_000));
  const turnId = claimed!.turn.id;
  await f.db
    .update(agentWorkItems)
    .set({ agentHops: subscriptionLimits.agentHops })
    .where(eq(agentWorkItems.turnId, turnId));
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
  expect((await heard()).map((item) => [item.agentHops, item.goalTurnId])).toEqual([
    [0, null],
    [subscriptionLimits.agentHops, turnId],
  ]);
});

test("a peer response cannot echo back on the same task but can satisfy a separate wait", async () => {
  const x = await subscriptionFixture(f);
  const other = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Review",
  });
  const writer = await x.sibling("Writer");
  await f.forActor(x.agent.actorId).tasks.update(x.task.entityId, { title: "Draft" });
  const activityId = await lastActivity(x.task.entityId, x.agent.actorId);
  const subscription = await x.subscribe(
    { scope: "record", recordId: x.task.entityId, instructions: "Review changes." },
    "owner",
    { ...x.agentRef, userAgentId: writer.agentId, agentActorEntityId: writer.actorId },
  );
  await x.run((db) =>
    admitSubscriptionMatches(db, f.orgA, [
      { subscription, events: [{ entityId: x.task.entityId, activityId }] },
    ]),
  );
  const [claimed] = await x.claim({}, new Date(Date.now() + 70_000));
  for (const task of [x.task, other])
    await x.subscribe({
      scope: "record",
      recordId: task.entityId,
      groups: ["content"],
      changedFields: ["title"],
      standing: true,
      instructions: "Record the new title.",
    });
  const events = await x.run((db) =>
    recordActivities(
      new RepositoryContext(db, {
        organizationId: f.orgA,
        actorEntityId: writer.actorId,
        turnId: claimed!.turn.id,
      }),
      [x.task, other].map(({ entityId }) => ({ entityId, action: "title_changed" as const })),
    ),
  );
  const heard = (await x.items()).filter((item) => item.userAgentId === x.agent.agentId);
  expect(heard.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ activityIds: [events[1]!.id] }),
  ]);
});

test("one source reply advances each responsible task once, even on replay", async () => {
  const x = await subscriptionFixture(f);
  const other = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Check" });
  const recorded = recordQueries();
  const subscription = await ensureResponsibleSubscription(
    recorded.db,
    { ...x.agentRef, kind: "harness" },
    { conversationId: x.dm.id, threadId: null },
  );
  expect(recorded.queries).toHaveLength(1);
  const messageId = crypto.randomUUID();
  const events = [x.task, other].map(({ entityId }) => ({
    entityId,
    entityType: "task" as const,
    messageId,
  }));
  const match = () =>
    x.run((db) => admitSubscriptionMatches(db, f.orgA, [{ subscription: subscription!, events }]));
  await match();
  await match();
  const items = await x.items();
  expect(new Set(items.map((item) => item.sessionId)).size).toBe(2);
  expect((await x.reload(subscription!)).eventsMatched).toBe(2);
});

test("racing inbox batches keep every event once alongside a harness subscription", async () => {
  const x = await subscriptionFixture(f);
  const a = await subscribedAssistant(f);
  const recordId = x.task.entityId;
  const harness = await x.subscribe({ scope: "record", recordId, instructions: "Watch it." });
  const watch = await a.subscribe({ scope: "record", recordId });
  const subscription = await a.reload(watch.subscriptionId);
  const events = Array.from({ length: 3 }, () => ({
    activityId: crypto.randomUUID(),
    entityId: recordId,
  }));
  const deliver = (batch: typeof events) =>
    x.run((tx) =>
      admitSubscriptionMatches(tx, f.orgA, [
        ...batch.map((event) => ({ subscription, events: [event] })),
        { subscription: harness, events: batch },
      ]),
    );
  await Promise.all([deliver(events.slice(0, 2)), deliver(events.slice(2))]);
  await deliver(events);
  const items = await a.items();
  expect(items).toHaveLength(1);
  const expected = events.map((event) => event.activityId).sort();
  expect(items[0]!.sourceRef.activityIds?.toSorted()).toEqual(expected);
  for (const row of [await a.reload(subscription.id), await x.reload(harness)])
    expect(row).toMatchObject({ eventsMatched: 3, eventsSkipped: 0 });
});

test("an unchanged audit, a fieldless update and an unrequested label edit stay quiet", async () => {
  const x = await subscriptionFixture(f);
  const entityId = x.task.entityId;
  const watch = await x.subscribe({ scope: "record", recordId: entityId, instructions: "Watch." });
  const write = () =>
    x.run((db) =>
      recordActivities(
        new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }),
        [
          { entityId, action: "updated" },
          {
            entityId,
            action: "updated",
            changedFields: ["title"],
            changes: { before: "A", after: "A" },
          },
          { entityId, action: "labels_changed" },
        ],
      ),
    );
  await write();
  expect(await x.items()).toEqual([]);
  await x.run((db) =>
    updateSubscription(
      db,
      watch,
      { standing: true, groups: ["content"], changedFields: ["labelIds"] },
      "owner",
    ),
  );
  const events = await write();
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ activityIds: [events[2]!.id] }),
  ]);
});

test("distinct standing filters keep their own obligations even with identical action text", async () => {
  const x = await subscriptionFixture(f);
  const common = { standing: true, instructions: "Report the change.", recordId: x.task.entityId };
  const narrow = await x.subscribe({
    ...common,
    scope: "record",
    groups: ["content"],
    changedFields: ["title"],
  });
  const broad = await x.subscribe({
    ...common,
    scope: "container",
    groups: ["content"],
  });
  await x.alice.tasks.update(x.task.entityId, { priority: "high" });
  expect((await x.reload(narrow)).eventsMatched).toBe(0);
  await x.alice.tasks.update(x.task.entityId, { title: "Ready" });
  expect((await x.reload(narrow)).eventsMatched).toBe(1);
  expect((await x.reload(broad)).eventsMatched).toBe(2);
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
  const rename = (entityId: string) =>
    recordActivities(ctx, [{ entityId, action: "updated", changedFields: ["title"] }]);
  await rename(other.entityId);
  const unsubscribed = tracked.queries.length;
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch.",
  });
  tracked.queries.length = 0;
  await rename(other.entityId);
  expect(tracked.queries.length).toBe(unsubscribed);
  expect(await x.items()).toEqual([]);
  await rename(x.task.entityId);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ source: "subscription_event", subscriptionId: subscription.id }),
  ]);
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
    changedFields: ["title" as const],
  };
  expect(groupMatches(subscription, "content", ["title", "priority"])).toBe(true);
  expect(groupMatches(subscription, "content", ["name"])).toBe(false);
  expect(groupMatches(subscription, "progress", [])).toBe(true);
  expect(groupMatches(subscription, "related", [])).toBe(false);
  expect(groupMatches(subscription, null, [])).toBe(false);
});
