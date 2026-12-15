import { subscriptionEarliestStart, type AgentPresenceView } from "@substrate/contracts/agent-work";

import {
  agentSubscriptions,
  agentWorkItems,
  messagingMessages,
  messagingParticipants,
} from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { conversationPresence } from "./presence";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function queued() {
  const x = await conversationSubscriptionFixture(f);
  const subscription = await x.subscribeTo();
  const root = await x.post({ userId: "bob" }, "The app crashed");
  const read = () =>
    conversationPresence(f.db, { userId: "bob", organizationId: f.orgA }, x.channel.id);
  return { ...x, subscription, root, read };
}

test("queued subscription presence names only the agent, source and eligibility time", async () => {
  const x = await queued();
  const [item] = await x.items();
  const expected: AgentPresenceView[] = [
    {
      agent: { actorId: x.agent.actorId, name: "Research", avatar: "100000" },
      anchorMessageId: x.root.id,
      threadId: null,
      status: "queued",
      availableAt: item!.availableAt.toISOString(),
    },
  ];
  expect(await x.read()).toEqual(expected);
  expect(await conversationPresence(f.db, x.owner, x.channel.id)).toEqual(expected);
  const reply = await x.post({ userId: "bob" }, "Here is the screenshot", x.root.id);
  expect(await x.read()).toMatchObject([{ anchorMessageId: reply.id, threadId: x.root.id }]);
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, reply.id));
  expect(await x.read()).toMatchObject([{ anchorMessageId: x.root.id }]);
});

test("a claimed batch stays queued until start and then becomes source-thread working presence", async () => {
  const x = await queued();
  const [turn] = await x.claim({}, new Date(Date.now() + 20_000));
  expect(turn).toBeDefined();
  expect(await x.read()).toMatchObject([{ status: "queued" }]);
  const work = await hostWork(f.db, x.agent.identity);
  const started = await work.start(turn!.turn.id, { attempt: 1, droppedItemIds: [] });
  expect(started.hints).toContainEqual(
    expect.objectContaining({
      domain: "messaging",
      scope: "agent-presence",
      conversationId: x.channel.id,
    }),
  );
  expect(await x.read()).toMatchObject([{ status: "running", anchorMessageId: x.root.id }]);
  const finished = await work.finish(turn!.turn.id, {
    attempt: 1,
    status: "completed",
    outcome: "silent",
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  expect(finished.hints).toContainEqual(
    expect.objectContaining({
      domain: "messaging",
      scope: "agent-presence",
      conversationId: x.channel.id,
    }),
  );
  expect(await x.read()).toEqual([]);
});

test("discarded batches leave queued presence and hint their source conversation", async () => {
  const x = await queued();
  const [item] = await x.items();
  const owner = await ownerAgentWork(f.db, x.owner);
  const discarded = await owner.discardItem(item!.id);
  expect(discarded.hints).toContainEqual(
    expect.objectContaining({
      domain: "messaging",
      scope: "agent-presence",
      conversationId: x.channel.id,
    }),
  );
  expect(await x.read()).toEqual([]);
});

test("paused or stale subscriptions never appear as queued presence", async () => {
  const x = await queued();
  await f.db
    .update(agentSubscriptions)
    .set({ revision: 2 })
    .where(eq(agentSubscriptions.id, x.subscription.id));
  expect(await x.read()).toEqual([]);
  await f.db
    .update(agentSubscriptions)
    .set({ revision: 1, status: "paused", pauseReason: "owner" })
    .where(eq(agentSubscriptions.id, x.subscription.id));
  expect(await x.read()).toEqual([]);
});

test("rate-limited work is queued without pretending it is still gathering messages", async () => {
  const x = await queued();
  const until = new Date(Date.now() + 10 * 60_000);
  const availableAt = subscriptionEarliestStart("conversation", until)!;
  await f.db
    .update(agentSubscriptions)
    .set({ burstFullAt: until })
    .where(eq(agentSubscriptions.id, x.subscription.id));
  await f.db.update(agentWorkItems).set({ availableAt, deadlineAt: availableAt });
  expect(await x.read()).toEqual([
    {
      agent: { actorId: x.agent.actorId, name: "Research", avatar: "100000" },
      anchorMessageId: x.root.id,
      threadId: null,
      status: "queued",
    },
  ]);
});

test("queued presence checks the reader's access and the subscription owner's current access", async () => {
  const x = await queued();
  const privateChannel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Private", private: true });
  await x.subscribeTo(privateChannel.id);
  await x.post({ userId: "alice" }, "Private report", undefined, privateChannel.id);
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(bob.conversationWork(privateChannel.id)).rejects.toThrow();
  expect(await conversationPresence(f.db, x.owner, privateChannel.id)).toHaveLength(1);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(eq(messagingParticipants.conversationId, privateChannel.id));
  expect(await conversationPresence(f.db, x.owner, privateChannel.id)).toEqual([]);
  expect(await x.read()).toHaveLength(1);
  await f.db.update(agentWorkItems).set({ held: true });
  expect(await x.read()).toEqual([]);
});
