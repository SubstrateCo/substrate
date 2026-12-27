import {
  agentSubscriptions,
  agentWorkItems,
  agentTurns,
  desktopDevices,
  member,
  userAgents,
} from "../../../../schema";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { finishInput } from "../../../../testing/agent-work/host";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { createMessagingService } from "../../../messaging/service";
import { finishHeldTurn, startTurn } from "../../host/lifecycle/lifecycle";
import { fireDueReviews, fireReviews, isoWeek } from "./review";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const day = 86_400_000;

async function reviewed() {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Secret plan for the launch.",
  });
  const heard = (at: Date, events = 1) =>
    f.db
      .update(agentSubscriptions)
      .set({ lastEventAt: at, eventsMatched: events })
      .where(eq(agentSubscriptions.id, subscription.id));
  const fire = (now = new Date()) => x.run((tx) => fireDueReviews(tx, now));
  const reviews = () =>
    f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "subscription_review"));
  return { ...x, subscription, heard, fire, reviews };
}

test("an agent whose subscriptions heard events this week gets one weekly review with figures", async () => {
  const x = await reviewed();
  const now = new Date();
  await x.heard(new Date(now.getTime() - day), 3);
  expect(await x.fire(now)).toBe(1);
  const [review] = await x.reviews();
  expect(review!.sourceRef).toEqual({
    source: "subscription_review",
    reason: "weekly",
    period: isoWeek(now),
  });
  expect(review!.body).toContain(
    `- ${x.subscription.id} on record ${x.task.entityId}: active; events matched 3, skipped 0 in total; 0 turns, 0 replies, 0 silent; proposals 0 approved, 0 declined.`,
  );
  expect(review!.body).not.toContain("Secret plan");
  const [claimed] = await x.claim({}, new Date(Date.now() + 5_000));
  expect(claimed!.session.origin).toEqual({ conversationId: x.dm.id, threadId: null });

  await x.heard(new Date());
  expect(await x.fire(new Date(now.getTime() + 2 * day))).toBe(0);
  expect(await x.reviews()).toHaveLength(1);
});

test("resume refreshes weekly evidence and start rejects a withdrawn match", async () => {
  const x = await reviewed();
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  await pause(true);
  await x.heard(new Date());
  expect(await x.fire()).toBe(1);
  expect(await x.claim()).toEqual([]);
  await x.heard(new Date(), 4);
  await pause(false);
  const [claimed] = await x.claim();
  expect(claimed!.items[0]!.body).toContain("events matched 4");
  await f.db.delete(agentSubscriptions).where(eq(agentSubscriptions.id, x.subscription.id));
  const start = await x.run((tx) =>
    startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  expect(start.status).toBe("cancelled");
  expect(await x.claim()).toEqual([]);
});

test("changed figures after claim require one fresh claim before the review runs", async () => {
  const x = await reviewed();
  await x.heard(new Date());
  expect(await x.fire()).toBe(1);
  const [first] = await x.claim();
  const start = (id: string) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  await x.heard(new Date(), 5);
  expect((await start(first!.turn.id)).status).toBe("cancelled");
  const [fresh] = await x.claim();
  expect(fresh!.items[0]!.id).toBe(first!.items[0]!.id);
  expect(fresh!.items[0]!.body).toContain("events matched 5");
  expect((await start(fresh!.turn.id)).status).toBe("running");
  expect(await x.fire()).toBe(0);
});

test("a missed weekly review does not replay after its evidence ages out", async () => {
  const x = await reviewed();
  const now = new Date();
  await x.heard(now);
  expect(await x.fire(now)).toBe(1);
  const resumed = new Date(now.getTime() + 8 * day);
  expect(await x.claim({}, resumed)).toEqual([]);
  await x.heard(resumed, 2);
  expect(await x.fire(resumed)).toBe(1);
  const [fresh] = await x.claim({}, resumed);
  expect(fresh!.items).toHaveLength(1);
  expect(fresh!.items[0]!.body).toContain(isoWeek(resumed));
});

test("no review for an agent with nothing to report, a disabled agent, or one its owner never messaged", async () => {
  const x = await reviewed();
  await x.heard(new Date(Date.now() - 8 * day));
  expect(await x.fire()).toBe(0);

  await x.heard(new Date());
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  expect(await x.fire()).toBe(0);
  await f.db.delete(agentSubscriptions).where(eq(agentSubscriptions.id, x.subscription.id));

  const sibling = await x.sibling("Sibling");
  await f.db.insert(agentSubscriptions).values({
    organizationId: f.orgA,
    userAgentId: sibling.agentId,
    agentActorEntityId: sibling.actorId,
    ownerUserId: "alice",
    scope: "type",
    entityTypes: ["task"],
    filter: { groups: ["content"], changedFields: [], taskStatus: null, rootMessagesOnly: false },
    status: "active",
    createdBy: "agent",
    destinationConversationId: x.dm.id,
    lastEventAt: new Date(),
  });
  const recorded = recordQueries();
  expect(await recorded.db.transaction((tx) => fireDueReviews(tx))).toBe(0);
  expect(await x.reviews()).toEqual([]);
  expect(recorded.queries).toHaveLength(1);
});

test("weekly reviews reach an eligible agent after 100 without owner DMs", async () => {
  const x = await reviewed();
  const agents = [];
  for (let i = 0; i <= 100; i++) agents.push(await x.sibling(`Sibling ${i}`));
  const last = agents.sort((a, b) => a.agentId.localeCompare(b.agentId)).at(-1)!;
  const dm = await createMessagingService(f.db, {
    organizationId: f.orgA,
    userId: "alice",
  }).createConversation({ kind: "agent_dm", agentIds: [last.agentId] });
  const now = new Date();
  await f.db.insert(agentSubscriptions).values(
    agents.map((agent) => ({
      ...x.subscription,
      id: crypto.randomUUID(),
      userAgentId: agent.agentId,
      agentActorEntityId: agent.actorId,
      destinationConversationId: dm.id,
      lastEventAt: now,
    })),
  );
  expect(await x.fire(now)).toBe(1);
  expect((await x.reviews()).map((row) => row.userAgentId)).toEqual([last.agentId]);
});

test("an owner's agents in different workspaces keep weekly review subscriptions and timing separate", async () => {
  const x = await reviewed();
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  const agentB = await ownedAgent(f, "alice", "Helper in B", f.orgB);
  const dm = await createMessagingService(f.db, {
    organizationId: f.orgB,
    userId: "alice",
  }).createConversation({ kind: "agent_dm", agentIds: [agentB.agentId] });
  const [other] = await f.db
    .insert(agentSubscriptions)
    .values({
      organizationId: f.orgB,
      userAgentId: agentB.agentId,
      agentActorEntityId: agentB.actorId,
      ownerUserId: "alice",
      scope: "type",
      entityTypes: ["task"],
      filter: { groups: ["content"], changedFields: [], taskStatus: null, rootMessagesOnly: false },
      status: "active",
      createdBy: "owner",
      destinationConversationId: dm.id,
    })
    .returning();
  const now = new Date();
  await x.heard(now);
  expect(await x.fire(now)).toBe(1);
  const first = (await x.reviews()).find((review) => review.organizationId === f.orgA)!;
  expect(first.body).toContain(x.subscription.id);
  expect(first.body).not.toContain(other!.id);

  await f.db
    .update(agentSubscriptions)
    .set({ lastEventAt: now })
    .where(eq(agentSubscriptions.id, other!.id));
  expect(await x.fire(now)).toBe(1);
  const second = (await x.reviews()).find((review) => review.organizationId === f.orgB)!;
  expect(second.body).toContain(other!.id);
  expect(second.body).not.toContain(x.subscription.id);
});

test("a review period is the ISO week in UTC", () => {
  expect(isoWeek(new Date("2026-11-30T10:00:00Z"))).toBe("2026-W49");
  expect(isoWeek(new Date("2026-12-06T23:59:59Z"))).toBe("2026-W49");
  expect(isoWeek(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
  expect(isoWeek(new Date("2027-01-04T00:00:00Z"))).toBe("2027-W01");
});

test("failed weekly reviews retry in the same week without consuming their evidence window", async () => {
  const x = await reviewed();
  const now = new Date();
  await x.heard(now);
  expect(await x.fire(now)).toBe(1);
  const [first] = await x.claim({}, new Date(now.getTime() + 1000));
  await x.run((tx) =>
    startTurn(
      tx,
      x.identity,
      first!.turn.id,
      { attempt: 1, droppedItemIds: [] },
      new Date(now.getTime() + 1000),
    ),
  );
  await x.run((tx) =>
    finishHeldTurn(
      tx,
      x.identity,
      first!.turn.id,
      {
        ...finishInput(),
        status: "failed",
        error: "Unavailable",
      },
      new Date(now.getTime() + 2000),
    ),
  );
  expect(await x.fire(new Date(now.getTime() + 10 * 60_000))).toBe(0);
  const retryAt = new Date(now.getTime() + 31 * 60_000);
  expect(await x.fire(retryAt)).toBe(1);
  const [retry] = await x.claim({}, retryAt);
  const before = first!.items[0]!.sourceRef;
  const after = retry!.items[0]!.sourceRef;
  expect(after.source === "subscription_review" && after.review?.since).toBe(
    before.source === "subscription_review" ? before.review?.since : undefined,
  );
  expect(retry!.items[0]!.id).not.toBe(first!.items[0]!.id);
});

test("successful weekly review boundaries survive a long pause and failed later attempts", async () => {
  const x = await reviewed();
  const now = new Date();
  await x.heard(now);
  await x.fire(now);
  const [first] = await x.claim({}, new Date(now.getTime() + 1000));
  await x.run((tx) =>
    startTurn(
      tx,
      x.identity,
      first!.turn.id,
      { attempt: 1, droppedItemIds: [] },
      new Date(now.getTime() + 1000),
    ),
  );
  await x.run((tx) =>
    finishHeldTurn(
      tx,
      x.identity,
      first!.turn.id,
      finishInput("replied"),
      new Date(now.getTime() + 2000),
    ),
  );
  await x.heard(new Date(now.getTime() + day));
  // The unreviewed event is now older than the former rolling seven-day window.
  const resumed = new Date(now.getTime() + 12 * day);
  expect(await x.fire(resumed)).toBe(1);
  const [next] = await x.claim({}, resumed);
  const ref = next!.items[0]!.sourceRef;
  expect(ref.source === "subscription_review" && ref.review).toMatchObject({
    since: now.toISOString(),
    previousTurnId: first!.turn.id,
  });
  expect(next!.items[0]!.body).toContain("event counts are lifetime totals");
  expect(
    (await f.db.select().from(agentTurns).where(eq(agentTurns.id, first!.turn.id)))[0]!.status,
  ).toBe("completed");
});

test("idle fireReviews skips opening a write transaction when no subscriptions have recent events", async () => {
  const recorded = recordQueries();
  const committed = await fireReviews(recorded.db, new Date());
  expect(committed).toEqual({ result: 0, hints: [] });
  expect(recorded.queries).toHaveLength(1);
});
