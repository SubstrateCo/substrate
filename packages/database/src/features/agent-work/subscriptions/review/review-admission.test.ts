import { sessionKeys } from "@substrate/contracts/agent-work";

import { agentSubscriptions } from "../../../../schema";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { admit } from "../../admission/admission";
import { isoWeek } from "./review";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a subscription review runs once per period in the owner's DM with current figures", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch",
  });
  const now = new Date();
  await f.db
    .update(agentSubscriptions)
    .set({ lastEventAt: now, eventsMatched: 2 })
    .where(eq(agentSubscriptions.id, subscription.id));
  const review = {
    type: "review" as const,
    agent: x.agentRef,
    reason: "weekly" as const,
    period: isoWeek(now),
    place: { conversationId: x.dm.id, threadId: null },
    body: "Old figures",
  };
  await x.run((tx) => admit(tx, [review]));
  await x.run((tx) => admit(tx, [review]));
  const [turn, ...rest] = await x.claim();
  expect(rest).toEqual([]);
  expect(turn!.turn.kind).toBe("unattended");
  expect(turn!.session).toMatchObject({ kind: "dm", key: sessionKeys.dm(x.dm.id) });
  expect(turn!.items).toEqual([
    expect.objectContaining({
      source: "subscription_review",
      sourceRef: expect.objectContaining({
        source: "subscription_review",
        reason: "weekly",
        period: review.period,
        subscriptions: [subscription.id],
        review: expect.objectContaining({ previousTurnId: null, messageIds: [], more: false }),
      }),
      body: expect.stringContaining("events matched 2"),
      lane: "background",
    }),
  ]);
});
