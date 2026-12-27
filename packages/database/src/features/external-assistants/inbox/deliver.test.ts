import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import {
  agentSubscriptions,
  agentWorkItems,
  entities,
  entityGrants,
  messagingMessages,
  type messagingConversations,
} from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { recordActivities } from "../../activity/activity";
import { createMessagingService } from "../../messaging/service";
import { assistantSettings } from "../identity/test-support";
import { deliverMessageToExternal } from "./delivery";
import {
  asAssistant,
  assistantDm,
  externalAssistant,
  inboxOf,
  joinConversation,
} from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const mention = (actorId: string) => `@[agent:${actorId}]`;

async function planning() {
  return f.messaging("alice").createConversation({
    kind: "channel",
    name: "planning",
    emails: ["bob@example.com"],
  });
}

async function storedMessage(id: string) {
  const [row] = await f.db.select().from(messagingMessages).where(eq(messagingMessages.id, id));
  return row!;
}

test("each owner message in the assistant's agent DM creates one direct_message item", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  const alice = f.messaging("alice");
  const first = await alice.sendMessage(dm.id, "Draft the notes");
  const reply = await alice.sendMessage(dm.id, "Add the risks", first.id);
  expect(await inboxOf(f)).toEqual([
    {
      id: expect.any(String),
      organizationId: f.orgA,
      assistantId: assistant.id,
      reason: "direct_message",
      sourceRef: { messageId: first.id, conversationId: dm.id },
      dedupeKey: `message:${first.id}`,
      state: "unhandled",
      revision: 1,
      createdAt: expect.any(Date),
      handledAt: null,
    },
    expect.objectContaining({
      reason: "direct_message",
      sourceRef: { messageId: reply.id, conversationId: dm.id, threadId: first.id },
    }),
  ]);

  // Routing the same message again never creates a second item.
  await deliverMessageToExternal(
    f.db,
    { userId: "alice", organizationId: f.orgA },
    await storedMessage(first.id),
    "agent_dm",
  );
  expect(await inboxOf(f)).toHaveLength(2);
});

test("only the owner's mention in a channel creates an item", async () => {
  const assistant = await externalAssistant(f);
  const channel = await planning();
  await joinConversation(f, channel.id, assistant);
  await f.messaging("bob").sendMessage(channel.id, `${mention(assistant.actorId)} do my work`);
  await f.messaging("alice").sendMessage(channel.id, "No mention here");
  expect(await inboxOf(f)).toEqual([]);

  const asked = await f
    .messaging("alice")
    .sendMessage(channel.id, `${mention(assistant.actorId)} draft the brief`);
  expect(await inboxOf(f)).toEqual([
    expect.objectContaining({
      assistantId: assistant.id,
      reason: "mention",
      sourceRef: { messageId: asked.id, conversationId: channel.id },
    }),
  ]);
});

test("agent messages create no item: the assistant's own and an internal agent's", async () => {
  const assistant = await externalAssistant(f);
  const agent = await ownedAgent(f);
  const channel = await planning();
  await joinConversation(f, channel.id, assistant);
  const alice = f.messaging("alice");
  await alice.addAgent(channel.id, agent.agentId);
  const root = await alice.sendMessage(channel.id, "Launch plan");
  await createMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  }).sendMessage(channel.id, `${mention(assistant.actorId)} over to you`, root.id);
  await asAssistant(f, assistant).reply({
    to: { conversationId: channel.id, threadId: root.id },
    body: `${mention(assistant.actorId)} note to self`,
  });
  expect(await inboxOf(f)).toEqual([]);
});

test("a disabled or removed assistant receives no item", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  const owner = assistantSettings(f.db, "alice", f.orgA);
  const alice = f.messaging("alice");
  await owner.update({ id: assistant.id, enabled: false });
  await alice.sendMessage(dm.id, "While off");
  expect(await inboxOf(f)).toEqual([]);
  await owner.update({ id: assistant.id, enabled: true });
  const on = await alice.sendMessage(dm.id, "While on");
  await owner.remove(assistant.id);
  // Removal deletes the assistant's direct conversation.
  expect(await rejection(alice.sendMessage(dm.id, "After removal"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await inboxOf(f)).map((item) => item.sourceRef.messageId)).toEqual([on.id]);
});

test("internal agents and assistants each receive only their own mentions", async () => {
  const assistant = await externalAssistant(f);
  const agent = await ownedAgent(f);
  const channel = await planning();
  await joinConversation(f, channel.id, assistant);
  const alice = f.messaging("alice");
  await alice.addAgent(channel.id, agent.agentId);
  const work = () => f.db.select().from(agentWorkItems);

  const toAgent = await alice.sendMessage(channel.id, `${mention(agent.actorId)} research this`);
  expect((await work()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ source: "owner_message", messageId: toAgent.id, reason: "mention" }),
  ]);
  expect(await inboxOf(f)).toEqual([]);

  const toAssistant = await alice.sendMessage(channel.id, `${mention(assistant.actorId)} draft it`);
  expect((await inboxOf(f)).map((item) => item.sourceRef.messageId)).toEqual([toAssistant.id]);
  expect(await work()).toHaveLength(1);
});

test("delivery reads nothing for a plain message or an agent's, and once to find assistants", async () => {
  const assistant = await externalAssistant(f);
  const agent = await ownedAgent(f);
  const channel = await planning();
  await joinConversation(f, channel.id, assistant);
  const alice = f.messaging("alice");
  await alice.addAgent(channel.id, agent.agentId);
  const owner = { userId: "alice", organizationId: f.orgA };
  const statements = async (
    messageId: string,
    scope: { userId: string; organizationId: string; actorEntityId?: string } = owner,
    kind: (typeof messagingConversations.$inferSelect)["kind"] = "channel",
  ) => {
    const recorded = recordQueries();
    await deliverMessageToExternal(recorded.db, scope, await storedMessage(messageId), kind);
    return recorded.queries.length;
  };
  const plain = await alice.sendMessage(channel.id, "Plain update");
  const toAgent = await alice.sendMessage(channel.id, `${mention(agent.actorId)} research`);
  const toAssistant = await alice.sendMessage(channel.id, `${mention(assistant.actorId)} draft`);

  expect(await statements(plain.id)).toBe(0);
  expect(await statements(toAssistant.id, { ...owner, actorEntityId: agent.actorId })).toBe(0);
  // One read finds no assistant among the mentioned agents.
  expect(await statements(toAgent.id)).toBe(1);
  // One read, and one insert that the existing item turns into no change.
  expect(await statements(toAssistant.id)).toBe(2);
  expect(await inboxOf(f)).toHaveLength(1);
});

test("only the owner making the assistant responsible gives it work; other changes reach it through its responsible subscription, as an agent's", async () => {
  const assistant = await externalAssistant(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  await f.db
    .update(entities)
    .set({ responsibleActorEntityId: assistant.actorId })
    .where(eq(entities.entityId, task.entityId));
  const assign = (actorEntityId: string) =>
    f.db.transaction((tx) =>
      recordActivities(new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId }), [
        { entityId: task.entityId, action: "assignee_changed" },
      ]),
    );

  const [byBob] = await assign(f.bob);
  // Bob gives it no work; his change reaches it as an event of its system subscription.
  const [subscription] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.userAgentId, assistant.id));
  expect(subscription).toMatchObject({
    scope: "responsible",
    createdBy: "system",
    destinationConversationId: null,
    itemSequence: 1,
  });
  const initial = await inboxOf(f);
  expect(initial).toEqual([
    expect.objectContaining({
      reason: "subscription",
      sourceRef: { subscriptionId: subscription!.id, activityIds: [byBob!.id] },
    }),
  ]);
  const context = await asAssistant(f, assistant).getItemContext(initial[0]!.id);
  expect(context.instructions).toContain("Only your owner can change this protected subscription");
  expect(context.instructions).not.toContain("delete_subscriptions");
  const [byAlice] = await assign(f.alice);
  // The owner's change is work, once: it does not join the subscription item too.
  const items = await inboxOf(f);
  expect(items).toHaveLength(2);
  expect(items).toContainEqual(
    expect.objectContaining({
      assistantId: assistant.id,
      reason: "record_responsible",
      sourceRef: { entityId: task.entityId, activityIds: [byAlice!.id] },
      dedupeKey: `record:${task.entityId}:${byAlice!.id}`,
    }),
  );
  expect(items).toContainEqual(
    expect.objectContaining({
      reason: "subscription",
      sourceRef: { subscriptionId: subscription!.id, activityIds: [byBob!.id] },
    }),
  );
});
