import type { InboxSourceRef } from "@substrate/contracts/agent-work";

import { agentTurns, agentWorkItems, messagingMessages } from "../../../../schema";
import { subscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { dmTurn, insertTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { runWorkflow } from "../../workflow";
import { reviewCheckpoint } from "./checkpoint";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
type Review = Extract<InboxSourceRef, { source: "subscription_review" }>;

test("review evidence pages same-time reports and keeps the last successful digest, not a failed one", async () => {
  const x = await subscriptionFixture(f);
  const id = crypto.randomUUID();
  const from = new Date("2026-12-01T00:00:00Z");
  const at = new Date("2026-12-05T00:00:00Z");
  const through = new Date("2026-12-10T00:00:00Z");
  const seed = async (
    ref: InboxSourceRef,
    when: Date,
    status: "completed" | "failed",
    count = 1,
  ) => {
    const turn = await insertTurn(f.db, x.agent, dmTurn(x.dm.id, "unattended"));
    const session = await x.session({
      key: `dm:${x.dm.id}`,
      kind: "dm",
      origin: { conversationId: x.dm.id, threadId: null },
    });
    const item = await x.item(session, ref, { availableAt: when });
    await f.db
      .update(agentWorkItems)
      .set({ turnId: turn.id, status: "consumed" })
      .where(eq(agentWorkItems.id, item.id));
    await f.db
      .update(agentTurns)
      .set({ status, outcome: "replied", createdAt: when, finishedAt: when })
      .where(eq(agentTurns.id, turn.id));
    const messages = await f.db
      .insert(messagingMessages)
      .values(
        Array.from({ length: count }, () => ({
          conversationId: x.dm.id,
          authorActorEntityId: x.agent.actorId,
          authorOrganizationId: f.orgA,
          originTurnId: turn.id,
          body: "A published finding.",
          createdAt: when,
        })),
      )
      .returning({ id: messagingMessages.id });
    return { turn, messages };
  };
  const reports = await seed(
    {
      source: "subscription_event",
      subscriptionId: id,
      activityIds: [],
      messageIds: [],
      more: 0,
    },
    at,
    "completed",
    23,
  );
  const excluded = await seed(
    {
      source: "subscription_event",
      subscriptionId: crypto.randomUUID(),
      activityIds: [],
      messageIds: [],
      more: 0,
    },
    at,
    "completed",
  );
  const first = await runWorkflow(reviewCheckpoint(f.db, x.agentRef, through, [id]));
  const sorted = reports.messages.map(({ id }) => id).sort();
  expect(first.review.messageIds).toEqual(sorted.slice(0, 20));
  expect(first.review.more).toBe(true);
  expect(first.review.messageIds).not.toContain(excluded.messages[0]!.id);
  const ref: Review = {
    source: "subscription_review",
    reason: "weekly",
    period: "2026-W50",
    subscriptions: [id],
    review: { ...first.review, since: from.toISOString() },
  };
  const successful = await seed(ref, through, "completed");
  await seed(
    { ...ref, review: { ...ref.review!, through: new Date("2026-12-11T00:00:00Z").toISOString() } },
    new Date("2026-12-11T00:00:00Z"),
    "failed",
  );
  const next = await runWorkflow(
    reviewCheckpoint(f.db, x.agentRef, new Date("2026-12-12T00:00:00Z"), [id]),
  );
  expect(next.review.previousTurnId).toBe(successful.turn.id);
  expect(next.review.messageIds).toEqual([successful.messages[0]!.id, ...sorted.slice(20)]);
  expect(next.review.more).toBe(false);
});
