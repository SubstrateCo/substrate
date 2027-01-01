import { subscriptionLimits } from "@substrate/contracts/agent-work";

import { ValidationError } from "../../../errors";
import { agentSubscriptions } from "../../../schema";
import {
  conversationSubscriptionFixture,
  subscriptionFixture,
} from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { raceCommit } from "../../../testing/locks";
import { ensureThreadFollow } from "./automatic";
import { subscriptionPolicySql } from "./policy-sql";
import { createSubscription, type NewSubscription } from "./subscriptions";
import { expect, test } from "bun:test";
import { and, count, eq } from "drizzle-orm";

const f = setupDatabase();

async function fillManualBudget(x: Awaited<ReturnType<typeof subscriptionFixture>>) {
  await f.db.insert(agentSubscriptions).values(
    Array.from({ length: subscriptionLimits.perAgent - 1 }, () => ({
      ...x.agentRef,
      scope: "type" as const,
      entityTypes: ["project" as const],
      filter: {
        groups: ["lifecycle" as const],
        changedFields: [],
        taskStatus: null,
        rootMessagesOnly: false,
      },
      status: "active" as const,
      createdBy: "agent" as const,
      instructions: "Filler",
      destinationConversationId: x.dm.id,
    })),
  );
}

async function competeForLastSlot(
  x: Awaited<ReturnType<typeof subscriptionFixture>>,
  first: NewSubscription,
  second: NewSubscription,
) {
  const result = await raceCommit(
    (tx) => createSubscription(tx, { ...x.agentRef, kind: "harness" }, first, "owner"),
    () => Promise.allSettled([x.subscribe(second)]),
  );
  const [held] = await f.db
    .select({ count: count() })
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.userAgentId, x.agentRef.userAgentId),
        subscriptionPolicySql("countsTowardManualLimit"),
      ),
    );
  expect(held!.count).toBe(subscriptionLimits.perAgent);
  expect(result[0]!.status).toBe("rejected");
  if (result[0]!.status === "rejected") {
    expect(result[0]!.reason).toBeInstanceOf(ValidationError);
    expect(result[0]!.reason.message).toContain("Remove one first.");
  }
}

test("different manual targets cannot both consume the last subscription slot", async () => {
  const x = await subscriptionFixture(f);
  await fillManualBudget(x);
  await competeForLastSlot(
    x,
    { scope: "record", recordId: x.task.entityId, instructions: "Watch task." },
    { scope: "container", recordId: x.project.entityId, instructions: "Watch project." },
  );
});

test("different automatic follows cannot both be promoted into the last manual slot", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  const first = await x.post({ userId: "alice" }, "First topic");
  const second = await x.post({ userId: "alice" }, "Second topic");
  const follow = (threadId: string) =>
    x.run((tx) => ensureThreadFollow(tx, x.agentRef, x.channel.id, threadId));
  await follow(first.id);
  const losingFollow = await follow(second.id);
  await fillManualBudget(x);
  await competeForLastSlot(
    x,
    {
      scope: "conversation",
      conversationId: x.channel.id,
      threadId: first.id,
      instructions: "Persist first.",
    },
    {
      scope: "conversation",
      conversationId: x.channel.id,
      threadId: second.id,
      instructions: "Persist second.",
    },
  );
  expect(await x.reload(losingFollow)).toMatchObject({
    automaticSlot: losingFollow.automaticSlot,
    expiresAt: losingFollow.expiresAt,
    instructions: losingFollow.instructions,
    revision: losingFollow.revision,
  });
});
