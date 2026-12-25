import { subscriptionLimits } from "@substrate/contracts/agent-work";

import {
  agentWorkItems,
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  userAgents,
} from "../../../../schema";
import { conversationSubscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { rejection } from "../../../../testing/rejection";
import {
  asAssistant,
  externalAssistant,
  inboxOf,
  joinConversation,
} from "../../../external-assistants/inbox/test-support";
import { createMessagingService } from "../../../messaging/service";
import { admitSubscriptionMatches } from "../../subscriptions/events/match";
import { claimThreadReply } from "./decision";
import { routeMessage } from "./router";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

const bob = { userId: "bob" };

test("an external speaker does not block channel watches or receive inferred mentions", async () => {
  const x = await conversationSubscriptionFixture(f);
  const assistant = await externalAssistant(f);
  await joinConversation(f, x.channel.id, assistant);
  const mention = `@[agent:${assistant.actorId}]`;
  const root = await x.post({ userId: "alice" }, `${mention} Check the launch date`);
  await x.subscribeTo();
  await asAssistant(f, assistant).reply({
    to: { conversationId: x.channel.id, threadId: root.id },
    body: "Friday",
  });
  const reply = await x.post(
    { userId: "alice" },
    `> ${mention} Check the launch date\nLaunch moves to Monday`,
    root.id,
  );
  expect((await inboxOf(f, assistant.id)).map((item) => item.sourceRef.messageId)).toEqual([
    root.id,
  ]);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ messageIds: [reply.id] }),
  ]);
});

test("a person's channel message, top-level or in a thread, reaches the agent subscribed to the channel", async () => {
  const x = await conversationSubscriptionFixture(f);
  const subscription = await x.subscribeTo();
  const root = await x.post(bob, "Launch moves to Friday");
  const reply = await x.post({ userId: "alice" }, "Noted", root.id);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    {
      source: "subscription_event",
      revision: 1,
      subscriptionId: subscription.id,
      thread: { id: root.id, root: true },
      activityIds: [],
      messageIds: [root.id, reply.id],
      more: 0,
    },
  ]);
  expect(await x.reload(subscription)).toMatchObject({ eventsMatched: 2, eventsSkipped: 0 });
});

test("a group message reaches the agent subscribed to the group; other conversations reach nobody", async () => {
  const x = await conversationSubscriptionFixture(f);
  const [group] = await f.db
    .insert(messagingConversations)
    .values({ organizationId: f.orgA, kind: "group", createdBy: "alice" })
    .returning();
  await f.db.insert(messagingParticipants).values(
    [f.alice, f.bob].map((actorEntityId) => ({
      conversationId: group!.id,
      organizationId: f.orgA,
      actorEntityId,
      actorType: "human" as const,
    })),
  );
  const subscription = await x.subscribeTo(group!.id);
  await x.post(bob, "Elsewhere");
  const heard = await x.post(bob, "In the group", undefined, group!.id);
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id, messageIds: [heard.id] }),
  ]);
});

test("a rootMessagesOnly channel watch delivers top-level root messages and skips thread replies", async () => {
  const x = await conversationSubscriptionFixture(f);
  const subscription = await x.subscribeTo(x.channel.id, {
    rootMessagesOnly: true,
    instructions: "Intake new top-level bug reports only.",
  });
  const root = await x.post(bob, "Bug: crash on login");
  await x.post(bob, "Following up with a screenshot", root.id);
  await x.post({ userId: "alice" }, "Me too", root.id);
  // Work budget: only the root message queues work; thread replies are filtered out in SQL.
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id, messageIds: [root.id] }),
  ]);
  expect(
    (await rejection(x.subscribeTo(x.channel.id, { threadId: root.id, rootMessagesOnly: true })))
      .message,
  ).toContain("Only a whole-conversation subscription can filter to root messages.");
});

test("self messages and unanchored peer messages do not start work", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "alice" }, "Status thread");
  const other = await x.sibling("Other");
  for (const agent of [x.agent, other])
    await f.messaging("alice").addAgent(x.channel.id, agent.agentId);
  await x.subscribeTo();
  await x.post({ userId: "alice", actorEntityId: x.agent.actorId }, "My own note", root.id);
  await x.post({ userId: "alice", actorEntityId: other.actorId }, "Another agent's note", root.id);
  expect(await x.items()).toEqual([]);
});

test("an owner's mention in the channel wakes the agent once, not again through its subscription", async () => {
  const x = await conversationSubscriptionFixture(f);
  await f.messaging("alice").addAgent(x.channel.id, x.agent.agentId);
  await x.subscribeTo();
  const mention = await x.post({ userId: "alice" }, `@[agent:${x.agent.actorId}] take a look`);
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, mention.id));
  const hints = await x.run((db) =>
    routeMessage(db, { userId: "alice", organizationId: f.orgA }, stored!, "channel", true),
  );
  expect(hints).toEqual([]);
  const items = await f.db.select().from(agentWorkItems);
  expect(
    items.map((item) => [item.source, "messageId" in item.sourceRef && item.sourceRef.messageId]),
  ).toEqual([["owner_message", mention.id]]);
});

test("a message reaches nobody when the owner cannot see the conversation now, or the agent is disabled", async () => {
  const x = await conversationSubscriptionFixture(f);
  const closed = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "closed",
    private: true,
    emails: ["alice@example.com"],
  });
  const hidden = await x.subscribeTo(closed.id);
  const open = await x.subscribeTo();
  await f.messaging("alice").leaveConversation(closed.id);
  await x.post(bob, "Secret plans", undefined, closed.id);
  expect(await x.items()).toEqual([]);
  expect(await x.reload(hidden)).toMatchObject({ eventsMatched: 0 });

  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  await x.post(bob, "While the agent is off");
  expect(await x.items()).toEqual([]);
  expect(await x.reload(open)).toMatchObject({ eventsMatched: 0 });
});

test("a channel message that no subscription hears costs no subscription query", async () => {
  const x = await conversationSubscriptionFixture(f);
  const other = await f.messaging("alice").createConversation({ kind: "channel", name: "other" });
  await x.subscribeTo(other.id);
  const send = async () => {
    const recorded = recordQueries();
    await createMessagingService(recorded.db, {
      userId: "bob",
      organizationId: f.orgA,
    }).sendMessage(x.channel.id, "Hello");
    return recorded.queries.filter((query) => query.includes('"agent_subscriptions"'));
  };
  const unheard = await send();
  expect(unheard).toHaveLength(1);
  expect(unheard[0]).toContain('from "messaging_conversations"');
  expect(await x.items()).toEqual([]);
});

test("an ordinary channel watch hears agent messages within the hop limit", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "alice" }, "Thread");
  const subscription = await x.subscribeTo(x.channel.id, { threadId: root.id });
  const writer = await x.sibling("Writer");
  const watched = await x.subscribe(
    { scope: "record", recordId: x.project.entityId, instructions: "Watch the project." },
    "owner",
    {
      organizationId: f.orgA,
      userAgentId: writer.agentId,
      agentActorEntityId: writer.actorId,
      ownerUserId: "alice",
    },
  );
  await x.run((tx) =>
    admitSubscriptionMatches(tx, f.orgA, [
      {
        subscription: watched,
        events: [{ activityId: crypto.randomUUID(), entityId: x.project.entityId }],
      },
    ]),
  );
  const [claimed] = await x.claim({}, new Date(Date.now() + 70_000));
  const turnId = claimed!.turn.id;
  await f.db
    .update(agentWorkItems)
    .set({ agentHops: subscriptionLimits.agentHops })
    .where(eq(agentWorkItems.turnId, turnId));
  const postInTurn = async () => {
    const [message] = await f.db
      .insert(messagingMessages)
      .values({
        conversationId: x.channel.id,
        authorActorEntityId: writer.actorId,
        authorOrganizationId: f.orgA,
        body: "Findings",
        threadId: root.id,
        originTurnId: turnId,
      })
      .returning();
    await x.run((tx) =>
      routeMessage(
        tx,
        { userId: "alice", organizationId: f.orgA, actorEntityId: writer.actorId },
        message!,
        "channel",
        true,
      ),
    );
  };
  const heard = async () =>
    (await x.items()).filter((item) => item.userAgentId === x.agent.agentId);

  await postInTurn();
  expect(await heard()).toEqual([]);
  expect(await x.reload(subscription)).toMatchObject({ eventsSkipped: 1 });

  await f.db
    .update(agentWorkItems)
    .set({ agentHops: subscriptionLimits.agentHops - 1 })
    .where(eq(agentWorkItems.turnId, turnId));
  await postInTurn();
  expect((await heard()).map((item) => [item.agentHops, item.goalTurnId])).toEqual([
    [subscriptionLimits.agentHops, turnId],
  ]);
});

test("an uncertain classifier decision still lets an explicit channel watch hear the message", async () => {
  const x = await conversationSubscriptionFixture(f);
  const bobAgent = await x.sibling("BobResearch");
  const watch = await x.subscribeTo();
  const root = await x.post({ userId: "bob" }, "Release discussion");
  await f.messaging("alice").addAgent(x.channel.id, bobAgent.agentId);
  await x.post({ userId: "alice", actorEntityId: bobAgent.actorId }, "Notes", root.id);
  const reply = await x.post({ userId: "alice" }, "What should we do next?", root.id);
  const claim = await claimThreadReply(f.db);
  expect(claim?.messageId).toBe(reply.id);
  expect(claim?.packet?.agents).toEqual(["BobResearch"]);
  await claim!.complete(null);
  expect((await x.items()).map((item) => item.sourceRef)).toContainEqual(
    expect.objectContaining({
      subscriptionId: watch.id,
      messageIds: expect.arrayContaining([reply.id]),
    }),
  );
});
