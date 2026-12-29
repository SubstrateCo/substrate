import { subscriptionLimits } from "@substrate/contracts/agent-work";

import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { subscribedAssistant } from "../subscriptions/test-support";
import { deliverSubscriptionEventsToInbox } from "./subscription-items";
import { expect, test } from "bun:test";

const f = setupDatabase();
const cap = subscriptionLimits.eventIds;
const ids = (length: number) => Array.from({ length }, () => crypto.randomUUID());

async function watchTask() {
  const x = await subscribedAssistant(f);
  const { subscriptionId } = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const subscription = await x.reload(subscriptionId);
  if (subscription.itemSequence === null) throw new Error("Expected an inbox subscription.");
  return { ...x, subscription: { ...subscription, itemSequence: subscription.itemSequence } };
}

test("one oversized subscription match keeps every activity and counts it once", async () => {
  const x = await watchTask();
  const activityIds = ids(cap * 2 + 1);
  await f.db.transaction((tx) =>
    deliverSubscriptionEventsToInbox(tx, [
      { subscription: x.subscription, activityIds, messageIds: [] },
    ]),
  );
  const lists = (await x.items()).map((item) => item.sourceRef.activityIds);
  expect(lists.map((list) => list?.length)).toEqual([cap, cap, 1]);
  expect(lists.flat()).toEqual(activityIds);
  expect(await x.reload(x.subscription.id)).toMatchObject({
    eventsMatched: activityIds.length,
    itemSequence: 3,
  });
});

test("two writers starting the same inbox item deliver both events exactly once", async () => {
  const x = await watchTask();
  const events = ids(2);
  await Promise.all(
    events.map((id) =>
      f.db.transaction((tx) =>
        deliverSubscriptionEventsToInbox(tx, [
          { subscription: x.subscription, activityIds: [id], messageIds: [] },
        ]),
      ),
    ),
  );
  const items = await x.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef.activityIds?.toSorted()).toEqual(events.toSorted());
  expect(await x.reload(x.subscription.id)).toMatchObject({ eventsMatched: 2, itemSequence: 1 });
});

test("one retry catches up with a writer that filled two items", async () => {
  const x = await watchTask();
  const tracked = recordQueries();
  for (const itemSequence of [0, 1]) {
    await deliverSubscriptionEventsToInbox(tracked.db, [
      { subscription: { ...x.subscription, itemSequence }, activityIds: ids(cap), messageIds: [] },
    ]);
  }
  expect(tracked.queries).toHaveLength(2);
  const event = ids(1);
  await deliverSubscriptionEventsToInbox(tracked.db, [
    { subscription: x.subscription, activityIds: event, messageIds: [] },
  ]);
  expect(tracked.queries).toHaveLength(4);
  expect((await x.items())[2]!.sourceRef.activityIds).toEqual(event);
  expect(await x.reload(x.subscription.id)).toMatchObject({
    eventsMatched: cap * 2 + 1,
    itemSequence: 3,
  });
});
