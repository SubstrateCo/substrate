import { agentSubscriptions, agentWorkItems, userAgents } from "../../../schema";
import { setupDatabase } from "../../../testing/database";
import { subscriptionFixture } from "../../../testing/subscriptions";
import { fireDueReviews, isoWeek } from "./review";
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
    `- ${x.subscription.id} on record ${x.task.entityId}: level report, active; events matched 3, skipped 0 in total; 0 turns, 0 replies, 0 silent; proposals 0 approved, 0 declined.`,
  );
  // The body is server text: it names subscriptions by ID and repeats no instructions.
  expect(review!.body).not.toContain("Secret plan");
  const [claimed] = await x.claim({}, new Date(Date.now() + 5_000));
  expect(claimed!.session.origin).toEqual({ conversationId: x.dm.id, threadId: null });

  // A review in the last 7 days holds the next one back.
  await x.heard(new Date());
  expect(await x.fire(new Date(now.getTime() + 2 * day))).toBe(0);
  expect(await x.reviews()).toHaveLength(1);
});

test("no review for an agent with nothing to report, a disabled agent, or one its owner never messaged", async () => {
  const x = await reviewed();
  await x.heard(new Date(Date.now() - 8 * day));
  expect(await x.fire()).toBe(0);

  await x.heard(new Date());
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  expect(await x.fire()).toBe(0);
  await f.db.delete(agentSubscriptions).where(eq(agentSubscriptions.id, x.subscription.id));

  // This agent has no direct conversation with its owner; a timer never opens one.
  const sibling = await x.sibling("Sibling");
  await f.db.insert(agentSubscriptions).values({
    organizationId: f.orgA,
    userAgentId: sibling.agentId,
    agentActorEntityId: sibling.actorId,
    ownerUserId: "alice",
    scope: "type",
    entityTypes: ["task"],
    groups: ["content"],
    level: "report",
    status: "active",
    createdBy: "agent",
    destinationConversationId: x.dm.id,
    lastEventAt: new Date(),
  });
  expect(await x.fire()).toBe(0);
  expect(await x.reviews()).toEqual([]);
});

test("a review period is the ISO week in UTC", () => {
  expect(isoWeek(new Date("2026-11-30T10:00:00Z"))).toBe("2026-W49");
  expect(isoWeek(new Date("2026-12-06T23:59:59Z"))).toBe("2026-W49");
  // 2026 has 53 ISO weeks; its last one ends on Sunday, January 3, 2027.
  expect(isoWeek(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
  expect(isoWeek(new Date("2027-01-04T00:00:00Z"))).toBe("2027-W01");
});
