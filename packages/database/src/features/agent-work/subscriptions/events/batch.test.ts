import {
  sessionKeys,
  subscriptionLimits,
  subscriptionTiming,
} from "@substrate/contracts/agent-work";

import { agentSubscriptions, agentTurns } from "../../../../schema";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { finishTurn } from "../../host/lifecycle/finish";
import { ensureSession } from "../../queue/sessions";
import { admitSubscriptionMatches } from "./match";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const ms = (date: Date) => date.getTime();

test("matched events wait as one item per subscription: debounced, then started by the batch window", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch it.",
  });
  const match = (activityIds: string[], now: Date) =>
    x.run((tx) =>
      admitSubscriptionMatches(
        tx,
        f.orgA,
        [
          {
            subscription,
            events: activityIds.map((activityId) => ({ activityId, entityId: x.task.entityId })),
          },
        ],
        now,
      ),
    );
  const start = new Date();
  const first = crypto.randomUUID();
  await match([first], start);
  const [created] = await x.items();
  expect(ms(created!.availableAt)).toBe(ms(start) + subscriptionTiming.debounceMs);
  expect(ms(created!.deadlineAt)).toBe(ms(start) + subscriptionTiming.batchWindowMs);

  const later = new Date(ms(start) + 4.5 * 60_000);
  const second = crypto.randomUUID();
  await match([second], later);
  const items = await x.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ activityIds: [first, second], more: 0 });
  // The debounce would pass the window, so the item starts when the window ends.
  expect(ms(items[0]!.availableAt)).toBe(ms(start) + subscriptionTiming.batchWindowMs);

  // Past the cap, later events only count.
  const many = Array.from({ length: subscriptionLimits.eventIds }, () => crypto.randomUUID());
  await match(many, later);
  const [capped] = await x.items();
  expect(capped!.sourceRef).toMatchObject({ more: 2 });
  expect(
    capped!.sourceRef.source === "subscription_event" && capped!.sourceRef.activityIds,
  ).toHaveLength(subscriptionLimits.eventIds);
  expect(await x.reload(subscription)).toMatchObject({
    eventsMatched: 2 + subscriptionLimits.eventIds,
  });
});

test("the minimum interval delays the next batch without dropping it, and a claim sets the last fire", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    instructions: "Watch the project.",
  });
  const now = new Date();
  const lastFiredAt = new Date(ms(now) - 60_000);
  await f.db
    .update(agentSubscriptions)
    .set({ lastFiredAt })
    .where(eq(agentSubscriptions.id, subscription.id));
  await x.run((tx) =>
    admitSubscriptionMatches(
      tx,
      f.orgA,
      [
        {
          subscription: { ...subscription, lastFiredAt },
          events: [{ activityId: crypto.randomUUID(), entityId: x.task.entityId }],
        },
      ],
      now,
    ),
  );
  const [item] = await x.items();
  const earliestStart = ms(lastFiredAt) + subscriptionTiming.minIntervalMs.container;
  expect(ms(item!.availableAt)).toBe(earliestStart);
  expect(ms(item!.deadlineAt)).toBe(earliestStart);

  // Nothing starts before the interval ends.
  expect(await x.claim({}, new Date(earliestStart - 1_000))).toEqual([]);
  const claimedAt = new Date(earliestStart + 1_000);
  const [turn] = await x.claim({}, claimedAt);
  expect(turn!.turn.kind).toBe("unattended");
  expect(turn!.session.kind).toBe("subscription");
  expect((await x.reload(subscription)).lastFiredAt).toEqual(claimedAt);
});

test.each([false, true])(
  "budget-blocked events remain queued and resume without another event (queued before budget: %s)",
  async (queuedBeforeBudget) => {
    const x = await subscriptionFixture(f);
    const subscription = await x.subscribe({
      scope: "record",
      recordId: x.task.entityId,
      instructions: "Watch it.",
    });
    const session = await ensureSession(
      f.db,
      x.agentRef,
      {
        key: sessionKeys.subscription(subscription.id),
        kind: "subscription",
        destination: { conversationId: x.dm.id, threadId: null },
      },
      new Date(),
    );
    if (queuedBeforeBudget)
      await f.forActor(f.alice).tasks.update(x.task.entityId, { title: "Queued before budget" });
    const recent = new Date(Date.now() - 60 * 60_000);
    await f.db.insert(agentTurns).values(
      Array.from({ length: subscriptionLimits.dailyTurns }, () => ({
        ...x.agentRef,
        sessionId: session.id,
        folderKey: `test:${crypto.randomUUID()}`,
        kind: "unattended" as const,
        status: "completed" as const,
        createdAt: recent,
        finishedAt: recent,
      })),
    );
    await f.forActor(f.alice).tasks.update(x.task.entityId, { title: "Over budget" });
    await f.forActor(f.alice).tasks.update(x.task.entityId, { title: "Another event over budget" });
    const items = await x.items();
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.status).toBe("pending");
    expect(
      item.sourceRef.source === "subscription_event" && item.sourceRef.activityIds,
    ).toHaveLength(queuedBeforeBudget ? 3 : 2);
    expect(await x.reload(subscription)).toMatchObject({
      eventsMatched: queuedBeforeBudget ? 3 : 2,
      eventsSkipped: 0,
    });

    const eligibleAt = new Date(ms(recent) + subscriptionTiming.budgetWindowMs);
    expect(await x.claim({}, new Date(ms(eligibleAt) - 1))).toEqual([]);
    expect(await x.itemRow(item.id)).toMatchObject({
      status: "pending",
      sourceRef: item.sourceRef,
    });
    const claimed = await x.claim({}, eligibleAt);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.items.map((entry) => entry.id)).toEqual([item.id]);
    expect(await x.itemRow(item.id)).toMatchObject({
      status: "submitted",
      sourceRef: item.sourceRef,
    });
  },
);

test("queued subscriptions share the last budget slot and owner input still runs", async () => {
  const x = await subscriptionFixture(f);
  const record = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the task.",
  });
  await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    instructions: "Watch the project.",
  });
  const session = await x.session({
    key: sessionKeys.subscription(record.id),
    kind: "subscription",
    destination: { conversationId: x.dm.id, threadId: null },
  });
  const recent = new Date(Date.now() - 60_000);
  await f.db.insert(agentTurns).values(
    Array.from({ length: subscriptionLimits.dailyTurns - 1 }, () => ({
      ...x.agentRef,
      sessionId: session.id,
      folderKey: `test:${crypto.randomUUID()}`,
      kind: "unattended" as const,
      status: "completed" as const,
      createdAt: recent,
      finishedAt: recent,
    })),
  );
  await x.alice.tasks.update(x.task.entityId, { title: "Use the last slot" });
  const now = new Date(Date.now() + subscriptionTiming.batchWindowMs);
  const claims = (await Promise.all([x.claim({}, now), x.claim({}, now)])).flat();
  expect(claims).toHaveLength(1);
  const claimed = claims[0]!;
  await x.run(async (tx) =>
    finishTurn(
      tx,
      await x.turnRow(claimed.turn.id),
      { status: "completed", consumedItemIds: claimed.items.map((item) => item.id) },
      null,
      now,
    ),
  );
  expect(await x.claim({}, now)).toEqual([]);
  const pending = (await x.items()).filter((item) => item.status === "pending");
  expect(pending).toHaveLength(1);

  const ownerInput = await x.item(
    session,
    { source: "answer", requestId: crypto.randomUUID(), anchorMessageId: null },
    { availableAt: now },
  );
  const ownerTurns = await x.claim({}, now);
  expect(ownerTurns).toHaveLength(1);
  expect(ownerTurns[0]!.turn.kind).toBe("interactive");
  expect(ownerTurns[0]!.items.map((item) => item.id)).toContain(ownerInput.id);
});
