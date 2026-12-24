import { subscriptionLimits } from "@substrate/contracts/agent-work";

import { agentSubscriptions, agentTurns } from "../../../../schema";
import { conversationSubscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { finishTurn } from "../../host/lifecycle/finish";
import { startTurn } from "../../host/lifecycle/lifecycle";
import { requeueTurn } from "../../host/lifecycle/recovery";
import { subscriptionNextRuns } from "../next-run";
import { admitSubscriptionMatches } from "./match";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const minute = 60_000;
const at = (time: number) => new Date(time);

async function watching() {
  const x = await conversationSubscriptionFixture(f);
  const first = await x.post({ userId: "bob" }, "First report");
  const second = await x.post({ userId: "bob" }, "Second report");
  const detail = await x.post({ userId: "bob" }, "Version", first.id);
  const image = await x.post({ userId: "bob" }, "Screenshot", first.id);
  const subscription = await x.subscribeTo();
  const match = async (message: typeof first, time: number) => {
    const current = await x.reload(subscription);
    await x.run((db) =>
      admitSubscriptionMatches(
        db,
        f.orgA,
        [
          {
            subscription: current,
            events: [
              { messageId: message.id, conversationId: x.channel.id, threadId: message.threadId },
            ],
          },
        ],
        at(time),
      ),
    );
  };
  const pending = async () => (await x.items()).filter((item) => item.status === "pending");
  const finish = async (turnId: string, time: number) => {
    const row = await x.turnRow(turnId);
    await x.run((db) =>
      finishTurn(db, row, { status: "completed", outcome: "silent" }, null, at(time)),
    );
  };
  return { ...x, first, second, detail, image, subscription, match, pending, finish };
}

test("independent roots keep separate batches but share one admission guard and one counter update", async () => {
  const x = await watching();
  const { db, queries } = recordQueries();
  const events = [x.first, x.second].map(({ id }) => ({
    messageId: id,
    conversationId: x.channel.id,
  }));
  await db.transaction((tx) =>
    admitSubscriptionMatches(tx, f.orgA, [{ subscription: x.subscription, events }]),
  );
  expect(await x.pending()).toHaveLength(2);
  expect(await x.reload(x.subscription)).toMatchObject({ eventsMatched: 2, eventsSkipped: 0 });
  const writes = queries.filter((query) => query.includes('update "agent_subscriptions"'));
  expect(writes).toHaveLength(2);
  expect(writes.filter((query) => query.includes('"idempotent_requests"'))).toHaveLength(1);
  expect(writes.filter((query) => query.includes('"events_matched"'))).toHaveLength(1);
});

test("roots settle quickly while replies in another thread use their own longer window", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.detail, start);
  await x.match(x.second, start + 20_000);
  const pending = await x.pending();
  expect(pending).toHaveLength(2);
  expect(
    pending.find(
      (item) =>
        item.sourceRef.source === "subscription_event" &&
        item.sourceRef.messageIds.includes(x.detail.id),
    ),
  ).toMatchObject({
    availableAt: at(start + minute),
    deadlineAt: at(start + 3 * minute),
  });
  const [turn] = await x.claim({}, at(start + 30_000));
  expect(turn!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [x.second.id] }),
  ]);
});

test("reply bursts cause zero turns at the old ten-second cadence and one combined run after settling", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.detail, start);
  expect(await x.claim({}, at(start + 10_000))).toEqual([]);
  await x.match(x.image, start + 25_000);
  expect(await x.claim({}, at(start + 35_000))).toEqual([]);
  const [turn] = await x.claim({}, at(start + 85_000));
  expect(turn!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [x.detail.id, x.image.id] }),
  ]);
});

test("concurrent first replies and later merges keep one complete batch", async () => {
  const x = await watching();
  const start = Date.now();
  await Promise.all([x.match(x.detail, start), x.match(x.image, start)]);
  expect((await x.pending()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: expect.arrayContaining([x.detail.id, x.image.id]) }),
  ]);
  await Promise.all([x.match(x.first, start + 1_000), x.match(x.second, start + 1_000)]);
  expect(await x.pending()).toHaveLength(2);
  expect(await x.reload(x.subscription)).toMatchObject({ eventsMatched: 4, eventsSkipped: 0 });
});

test("a claim returned before it starts remains frozen beside the next batch", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.first, start);
  const [turn] = await x.claim({}, at(start + 10_000));
  await x.match(x.detail, start + 20_000);
  const row = await x.turnRow(turn!.turn.id);
  await x.run((db) => requeueTurn(db, row, at(start + 30_000), at(start + 30_000)));
  expect(await x.reload(x.subscription)).toMatchObject({ lastFiredAt: null, burstFullAt: null });
  expect(await x.pending()).toHaveLength(2);
  const [retry] = await x.claim({}, at(start + minute));
  const started = at(start + minute + 100);
  for (let i = 0; i < 2; i++)
    await x.run((db) =>
      startTurn(db, x.identity, retry!.turn.id, { attempt: 1, droppedItemIds: [] }, started),
    );
  expect(await x.reload(x.subscription)).toMatchObject({
    lastFiredAt: started,
    burstFullAt: at(started.getTime() + 3 * minute),
  });
  expect(retry!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [x.first.id] }),
  ]);
  await x.match(x.image, start + minute);
  const pending = await x.pending();
  expect(pending).toHaveLength(1);
  expect(pending[0]!.sourceRef).toMatchObject({ messageIds: [x.detail.id, x.image.id] });
});

test("separate ready threads share the subscription burst and wait without losing events", async () => {
  const x = await conversationSubscriptionFixture(f);
  const roots: Awaited<ReturnType<typeof x.post>>[] = [];
  for (let i = 0; i < 4; i++) roots.push(await x.post({ userId: "bob" }, `Report ${i}`));
  const subscription = await x.subscribeTo();
  const start = Date.now();
  await x.run((db) =>
    admitSubscriptionMatches(
      db,
      f.orgA,
      [
        {
          subscription,
          events: roots.map((message) => ({
            messageId: message.id,
            conversationId: x.channel.id,
            threadId: null,
          })),
        },
      ],
      at(start),
    ),
  );
  const heard = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const [turn] = await x.claim({}, at(start + 10_000 + i));
    expect(turn!.items).toHaveLength(1);
    const ref = turn!.items[0]!.sourceRef;
    if (ref.source === "subscription_event") for (const id of ref.messageIds) heard.add(id);
    await x.run((db) =>
      startTurn(
        db,
        x.identity,
        turn!.turn.id,
        { attempt: 1, droppedItemIds: [] },
        at(start + 10_000 + i),
      ),
    );
    const row = await x.turnRow(turn!.turn.id);
    await x.run((db) =>
      finishTurn(db, row, { status: "completed", outcome: "silent" }, null, at(start + 10_000 + i)),
    );
  }
  expect(await x.claim({}, at(start + 11_000))).toEqual([]);
  const [last] = await x.claim({}, at(start + 190_000));
  expect(last!.items).toHaveLength(1);
  const ref = last!.items[0]!.sourceRef;
  if (ref.source === "subscription_event") for (const id of ref.messageIds) heard.add(id);
  expect([...heard].sort()).toEqual(roots.map((message) => message.id).sort());
});

test("claiming checks the current rate limit even when admission used an older subscription snapshot", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.first, start);
  await f.db
    .update(agentSubscriptions)
    .set({ burstFullAt: at(start + 9 * minute) })
    .where(eq(agentSubscriptions.id, x.subscription.id));
  expect(await x.claim({}, at(start + 10_000))).toEqual([]);
  expect((await x.pending())[0]!.availableAt).toEqual(at(start + 3 * minute));
  const [turn] = await x.claim({}, at(start + 3 * minute));
  expect(turn!.items[0]!.sourceRef).toMatchObject({ messageIds: [x.first.id] });
});

test("replies cannot extend a batch past three minutes", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.detail, start);
  await x.match(x.image, start + 170_000);
  expect((await x.pending())[0]).toMatchObject({
    availableAt: at(start + 3 * minute),
    deadlineAt: at(start + 3 * minute),
  });
  await x.match(x.second, start + 170_000);
  const [turn] = await x.claim({}, at(start + 3 * minute));
  expect(turn!.items[0]!.sourceRef).toMatchObject({ messageIds: [x.detail.id, x.image.id] });
});

test("a root batch stays on its short window when replies arrive before its first run", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.first, start);
  await x.match(x.detail, start + 55_000);
  expect((await x.pending())[0]).toMatchObject({
    availableAt: at(start + minute),
    deadlineAt: at(start + minute),
  });
});

test("messages during a live run form a new batch and do not change the claimed IDs", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.first, start);
  const [first] = await x.claim({}, at(start + 10_000));
  await x.match(x.detail, start + 20_000);
  await x.match(x.image, start + 45_000);
  expect(
    (await x.items()).find((item) => item.id === first!.items[0]!.id)!.sourceRef,
  ).toMatchObject({ messageIds: [x.first.id] });
  expect(await x.claim({}, at(start + 105_000))).toEqual([]);
  await x.finish(first!.turn.id, start + 105_000);
  const [next] = await x.claim({}, at(start + 105_001));
  expect(next!.items.map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [x.detail.id, x.image.id] }),
  ]);
});

test("replaying a merged message after its run does not queue another batch or change counters", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.detail, start);
  await x.match(x.image, start + 20_000);
  const [turn] = await x.claim({}, at(start + 80_000));
  await x.finish(turn!.turn.id, start + 80_001);
  const before = await x.reload(x.subscription);
  await x.match(x.image, start + 90_000);
  expect(await x.pending()).toEqual([]);
  expect(await x.reload(x.subscription)).toMatchObject({
    eventsMatched: before.eventsMatched,
    eventsSkipped: before.eventsSkipped,
  });
});

test("a message beyond the listed-ID cap cannot start another turn when replayed", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Report");
  const replies: Awaited<ReturnType<typeof x.post>>[] = [];
  for (let i = 0; i <= subscriptionLimits.eventIds; i++)
    replies.push(await x.post({ userId: "bob" }, `Detail ${i}`, root.id));
  const subscription = await x.subscribeTo();
  const start = Date.now();
  const events = replies.map((message) => ({
    messageId: message.id,
    conversationId: x.channel.id,
    threadId: root.id,
  }));
  await x.run((db) => admitSubscriptionMatches(db, f.orgA, [{ subscription, events }], at(start)));
  const [turn] = await x.claim({}, at(start + minute));
  expect(turn!.items[0]!.sourceRef).toMatchObject({
    messageIds: replies.slice(0, subscriptionLimits.eventIds).map((message) => message.id),
    more: 1,
  });
  await x.run(async (db) =>
    finishTurn(
      db,
      await x.turnRow(turn!.turn.id),
      {
        status: "completed",
        outcome: "silent",
      },
      null,
      at(start + minute),
    ),
  );
  await x.run((db) =>
    admitSubscriptionMatches(
      db,
      f.orgA,
      [
        {
          subscription,
          events: events.slice(-1),
        },
      ],
      at(start + minute + 1),
    ),
  );
  expect((await x.items()).filter((item) => item.status === "pending")).toEqual([]);
  expect(await x.reload(subscription)).toMatchObject({
    eventsMatched: replies.length,
    eventsSkipped: 0,
  });
});

test("ready threads are claimed separately by deadline, and next-run views show the earliest batch", async () => {
  const x = await watching();
  const start = Date.now();
  await x.match(x.detail, start);
  await x.match(x.second, start + 30_000);
  const next = await subscriptionNextRuns(f.db, [await x.reload(x.subscription)], at(start));
  expect(next.get(x.subscription.id)!.startsAt).toBe(at(start + 40_000).toISOString());
  const [turn] = await x.claim({}, at(start + 4 * minute));
  expect(turn!.items).toHaveLength(1);
  expect(turn!.items[0]!.sourceRef).toMatchObject({ messageIds: [x.second.id] });
  expect(await x.pending()).toHaveLength(1);
  expect(
    await f.db.select().from(agentTurns).where(eq(agentTurns.sessionId, turn!.session.id)),
  ).toHaveLength(1);
});
