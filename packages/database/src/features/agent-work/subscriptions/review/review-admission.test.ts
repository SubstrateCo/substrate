import { sessionKeys } from "@substrate/contracts/agent-work";

import { setupDatabase } from "../../../../testing/database/database";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { admit } from "../../admission/admission";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a subscription review runs once per period in the owner's DM with its stored text", async () => {
  const x = await subscriptionFixture(f);
  const review = {
    type: "review" as const,
    agent: x.agentRef,
    reason: "weekly" as const,
    period: "2026-W48",
    place: { conversationId: x.dm.id, threadId: null },
    body: "Review your subscriptions for 2026-W48.",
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
      sourceRef: { source: "subscription_review", reason: "weekly", period: "2026-W48" },
      body: review.body,
      lane: "background",
    }),
  ]);
});
