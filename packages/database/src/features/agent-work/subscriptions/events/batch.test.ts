import {
  subscriptionLimits,
  subscriptionTiming,
  type RecordSubscriptionScope,
} from "@substrate/contracts/agent-work";

import { agentSubscriptions, agentTurns } from "../../../../schema";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { startTurn } from "../../host/lifecycle/lifecycle";
import { updateSubscription, type SubscriptionRow } from "../subscriptions";
import { admitSubscriptionMatches } from "./match";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const ms = (date: Date) => date.getTime();
const at = (time: number) => new Date(time);

async function watching(scope: RecordSubscriptionScope) {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope,
    recordId: scope === "record" ? x.task.entityId : x.project.entityId,
    instructions: "Watch it.",
  });
  /** Matches events as the matcher does: with the subscription as it is stored now. */
  const match = async (activityIds: string[], now: Date) => {
    const current: SubscriptionRow = await x.reload(subscription);
    await x.run((tx) =>
      admitSubscriptionMatches(
        tx,
        f.orgA,
        [
          {
            subscription: current,
            events: activityIds.map((activityId) => ({ activityId, entityId: x.task.entityId })),
          },
        ],
        now,
      ),
    );
  };
  /** Claims the subscription's turn at `now` and ends it, so the session is free again. */
  const run = async (now: Date) => {
    const [claimed] = await x.claim({}, now);
    expect(claimed?.session.kind).toBe("subscription");
    await x.run((db) =>
      startTurn(db, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }, now),
    );
    await f.db
      .update(agentTurns)
      .set({ status: "completed" })
      .where(eq(agentTurns.id, claimed!.turn.id));
    return claimed!;
  };
  const pending = async () => (await x.items()).filter((item) => item.status === "pending");
  return { x, subscription, match, run, pending };
}

test("a match read before a pause or brief change cannot queue stale work", async () => {
  const { x, subscription, match } = await watching("record");
  const deliverStale = () =>
    x.run((tx) =>
      admitSubscriptionMatches(tx, f.orgA, [
        {
          subscription,
          events: [{ activityId: crypto.randomUUID(), entityId: x.task.entityId }],
        },
      ]),
    );
  const paused = await x.run((tx) =>
    updateSubscription(tx, subscription, { paused: true }, "owner"),
  );
  await deliverStale();
  expect(await x.items()).toEqual([]);
  await x.run((tx) =>
    updateSubscription(tx, paused, { paused: false, instructions: "Report changes." }, "owner"),
  );
  await deliverStale();
  expect(await x.items()).toEqual([]);
  await match([crypto.randomUUID()], new Date());
  expect(await x.items()).toHaveLength(1);
  expect((await x.reload(subscription)).eventsMatched).toBe(1);
});

test("a batch claims receipts in one write and checks replays in one read", async () => {
  const { x, subscription } = await watching("record");
  const { db, queries } = recordQueries();
  const events = Array.from({ length: 20 }, () => ({
    activityId: crypto.randomUUID(),
    entityId: x.task.entityId,
  }));
  const match = async () => {
    queries.length = 0;
    await db.transaction((tx) => admitSubscriptionMatches(tx, f.orgA, [{ subscription, events }]));
    return queries.filter((query) => query.includes('"idempotent_requests"')).length;
  };
  const fresh = await match();
  const replay = await match();
  expect((await x.reload(subscription)).eventsMatched).toBe(20);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ activityIds: events.map((event) => event.activityId) }),
  ]);
  expect({ fresh, replay }).toEqual({ fresh: 1, replay: 2 });
});

test("matched events wait as one item per subscription: debounced, then started by the batch window", async () => {
  const { x, subscription, match } = await watching("record");
  const start = new Date();
  const first = crypto.randomUUID();
  await match([first], start);
  const [created] = await x.items();
  expect(ms(created!.availableAt)).toBe(ms(start) + subscriptionTiming.debounceMs);
  expect(ms(created!.deadlineAt)).toBe(ms(start) + subscriptionTiming.batchWindowMs);

  const later = at(ms(start) + subscriptionTiming.batchWindowMs - 5_000);
  const second = crypto.randomUUID();
  await match([second], later);
  const items = await x.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ activityIds: [first, second], more: 0 });
  expect(ms(items[0]!.availableAt)).toBe(ms(start) + subscriptionTiming.batchWindowMs);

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
  await match([second, many.at(-1)!], later);
  expect((await x.reload(subscription)).eventsMatched).toBe(2 + subscriptionLimits.eventIds);
  expect((await x.items())[0]!.sourceRef).toMatchObject({ more: 2 });
});

test("an event four minutes after a project subscription's last run starts after the debounce, not ten minutes after that run", async () => {
  const { x, subscription, match, run, pending } = await watching("container");
  const start = ms(new Date());
  await match([crypto.randomUUID()], at(start));
  const previous = at(start + subscriptionTiming.debounceMs);
  await run(previous);
  expect((await x.reload(subscription)).lastFiredAt).toEqual(previous);

  const event = at(ms(previous) + 4 * 60_000);
  await match([crypto.randomUUID()], event);
  const [item] = await pending();
  expect(ms(item!.availableAt)).toBe(ms(event) + subscriptionTiming.debounceMs);
  await run(item!.availableAt);
});

test("a subscription runs its burst back to back, then waits one refill without dropping events", async () => {
  const { x, match, run, pending } = await watching("container");
  const { burst, debounceMs, refillMs } = subscriptionTiming;
  let now = ms(new Date());
  const claims: number[] = [];
  for (let index = 0; index < burst; index++) {
    await match([crypto.randomUUID()], at(now));
    now += debounceMs;
    await run(at(now));
    claims.push(now);
  }

  const held = crypto.randomUUID();
  await match([held], at(now + 1_000));
  const [item] = await pending();
  const earliestStart = claims[0]! + refillMs.container;
  expect(ms(item!.availableAt)).toBe(earliestStart);
  expect(item!.sourceRef).toMatchObject({ activityIds: [held] });
  expect(await x.claim({}, at(earliestStart - 1_000))).toEqual([]);
  await run(at(earliestStart));
});

test("events from a newer subscription revision do not merge into a stale pending item", async () => {
  const { subscription, match, pending } = await watching("record");
  const start = new Date();
  const rev1Event = crypto.randomUUID();
  await match([rev1Event], start);
  await f.db
    .update(agentSubscriptions)
    .set({ revision: subscription.revision + 1 })
    .where(eq(agentSubscriptions.id, subscription.id));
  const rev2Event = crypto.randomUUID();
  await match([rev2Event], at(ms(start) + 1_000));

  const items = await pending();
  const revisions = items
    .map((item) =>
      item.sourceRef.source === "subscription_event"
        ? { revision: item.sourceRef.revision, activityIds: item.sourceRef.activityIds }
        : null,
    )
    .filter(Boolean);
  expect(revisions).toContainEqual({ revision: 2, activityIds: [rev2Event] });
});
