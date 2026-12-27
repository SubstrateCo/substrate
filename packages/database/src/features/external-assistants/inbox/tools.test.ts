import { RepositoryContext } from "../../../core/repository-context";
import { ConflictError, ValidationError } from "../../../errors";
import {
  agentWorkItems,
  entities,
  externalAssistants,
  messagingMessages,
  messagingParticipants,
} from "../../../schema";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { recordActivities } from "../../activity/activity";
import { callAs } from "../subscriptions/test-support";
import {
  asAssistant,
  assistantDm,
  externalAssistant,
  inboxOf,
  joinConversation,
} from "./test-support";
import { newestInboxItemId } from "./tools";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const mention = (actorId: string) => `@[agent:${actorId}]`;

async function dmItems(count: number) {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  for (let index = 0; index < count; index++)
    await f.messaging("alice").sendMessage(dm.id, `Task ${index}`);
  return { assistant, dm, items: await inboxOf(f, assistant.id) };
}

test("get_inbox lists open items oldest first, page by page, and all items on request", async () => {
  const { assistant, items } = await dmItems(3);
  const tools = asAssistant(f, assistant);
  await tools.acknowledge({ itemId: items[1]!.id, state: "handled", expectedRevision: 1 });

  const first = await tools.getInbox({ limit: 1 });
  expect(first.items.map((item) => item.id)).toEqual([items[0]!.id]);
  const second = await tools.getInbox({ limit: 1, cursor: first.nextCursor! });
  expect(second).toEqual({
    items: [
      {
        id: items[2]!.id,
        reason: "direct_message",
        state: "unhandled",
        revision: 1,
        source: items[2]!.sourceRef,
        createdAt: items[2]!.createdAt.toISOString(),
        handledAt: null,
      },
    ],
    nextCursor: null,
  });
  const all = await tools.getInbox({ state: "all" });
  expect(all.items.map(({ id, state }) => ({ id, state }))).toEqual([
    { id: items[0]!.id, state: "unhandled" },
    { id: items[1]!.id, state: "handled" },
    { id: items[2]!.id, state: "unhandled" },
  ]);
  expect(all.nextCursor).toBeNull();
  expect(await newestInboxItemId(f.db, assistant.id)).toBe(items[2]!.id);
});

test("get_item_context returns the thread, and hides it once the owner leaves the conversation", async () => {
  const assistant = await externalAssistant(f);
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "core", private: true });
  await joinConversation(f, channel.id, assistant);
  const root = await alice.sendMessage(channel.id, "Launch plan");
  const asked = await alice.sendMessage(
    channel.id,
    `${mention(assistant.actorId)} summarize`,
    root.id,
  );
  const [item] = await inboxOf(f);
  const tools = asAssistant(f, assistant);

  const context = await tools.getItemContext(item!.id);
  expect(context).toMatchObject({
    item: {
      id: item!.id,
      reason: "mention",
      source: { messageId: asked.id, conversationId: channel.id, threadId: root.id },
    },
    place: { conversationId: channel.id, threadId: root.id },
    record: null,
    instructions: null,
    truncated: false,
  });
  expect(context.messages.map(({ id, body, author }) => ({ id, body, kind: author.kind }))).toEqual(
    [
      { id: root.id, body: "Launch plan", kind: "owner" },
      { id: asked.id, body: `${mention(assistant.actorId)} summarize`, kind: "owner" },
    ],
  );

  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, channel.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await tools.getItemContext(item!.id)).toMatchObject({
    place: null,
    messages: [],
    record: null,
    instructions: expect.stringContaining("no longer available"),
  });
  expect((await rejection(tools.reply({ itemId: item!.id, body: "Done" }))).message).toContain(
    "Post with to instead",
  );
});

test("get_item_context names the record of a record item, with the work to do", async () => {
  const assistant = await externalAssistant(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  await f.db
    .update(entities)
    .set({ responsibleActorEntityId: assistant.actorId })
    .where(eq(entities.entityId, task.entityId));
  await f.db.transaction((tx) =>
    recordActivities(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      [{ entityId: task.entityId, action: "assignee_changed" }],
    ),
  );
  const [item] = await inboxOf(f);
  expect(await asAssistant(f, assistant).getItemContext(item!.id)).toMatchObject({
    place: null,
    messages: [],
    record: { entityId: task.entityId, type: "task", title: "Ship" },
    instructions: expect.stringContaining(`the assignee of task ${task.entityId}`),
  });
});

test("reply with itemId answers in the item's thread as the assistant and marks the item handled", async () => {
  const assistant = await externalAssistant(f);
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "planning" });
  await joinConversation(f, channel.id, assistant);
  const asked = await alice.sendMessage(
    channel.id,
    `${mention(assistant.actorId)} draft the brief`,
  );
  const [item] = await inboxOf(f);
  const verifiedAt = async () =>
    (
      await f.db
        .select({ at: externalAssistants.verifiedAt })
        .from(externalAssistants)
        .where(eq(externalAssistants.userAgentId, assistant.id))
    )[0]!.at;
  expect(await verifiedAt()).toBeNull();

  // The reply mentions the assistant itself: its own message must not give it work.
  const body = `${mention(assistant.actorId)} here is the brief`;
  const replied = await asAssistant(f, assistant).reply({ itemId: item!.id, body });
  expect(replied).toEqual({
    messageId: expect.any(String),
    conversationId: channel.id,
    threadId: asked.id,
    createdAt: expect.any(String),
    handledItemId: item!.id,
    questionId: null,
    attachments: [],
  });
  const [posted] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, replied.messageId));
  expect(posted).toMatchObject({
    authorActorEntityId: assistant.actorId,
    conversationId: channel.id,
    threadId: asked.id,
    body,
  });
  expect(await inboxOf(f)).toEqual([
    expect.objectContaining({
      id: item!.id,
      state: "handled",
      revision: 2,
      handledAt: expect.any(Date),
    }),
  ]);
  expect(await verifiedAt()).toBeInstanceOf(Date);
});

test("reply needs itemId or to; with both it posts at to and marks the item handled", async () => {
  const { assistant, dm, items } = await dmItems(1);
  const tools = asAssistant(f, assistant);
  const error = await rejection(tools.reply({ body: "Neither" }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("itemId");
  expect(await f.db.select().from(messagingMessages)).toHaveLength(1);

  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "news" });
  const replied = await tools.reply({
    itemId: items[0]!.id,
    to: { conversationId: channel.id },
    topLevel: true,
    body: "Posted where you asked",
  });
  expect(replied).toMatchObject({
    conversationId: channel.id,
    threadId: null,
    handledItemId: items[0]!.id,
  });
  expect(dm.id).not.toBe(channel.id);
});

test("topLevel posts a new top-level message in the item's conversation, and it gives no agent work", async () => {
  const x = await conversationSubscriptionFixture(f);
  const assistant = await externalAssistant(f);
  await joinConversation(f, x.channel.id, assistant);
  // Alice's agent watches the channel and is a member; her assistant watches it too.
  await x.subscribeTo();
  await f.db.insert(messagingParticipants).values({
    organizationId: f.orgA,
    conversationId: x.channel.id,
    actorEntityId: x.agent.actorId,
    actorType: "agent",
  });
  await callAs(f, assistant, "create_subscriptions", {
    requestId: crypto.randomUUID(),
    scope: "conversation",
    conversationId: x.channel.id,
    instructions: "Watch it",
  });
  const asked = await x.post({ userId: "alice" }, `${mention(assistant.actorId)} announce it`);
  const [item] = await inboxOf(f, assistant.id);
  const workBefore = await f.db.select().from(agentWorkItems);

  // It mentions itself and Alice's agent: an agent's message wakes neither.
  const body = `Launch is on. ${mention(assistant.actorId)} ${mention(x.agent.actorId)}`;
  const replied = await asAssistant(f, assistant).reply({ itemId: item!.id, topLevel: true, body });
  expect(replied).toMatchObject({
    conversationId: x.channel.id,
    threadId: null,
    handledItemId: item!.id,
  });
  const [posted] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, replied.messageId));
  expect(posted).toMatchObject({ threadId: null, authorActorEntityId: assistant.actorId, body });
  expect(posted!.id).not.toBe(asked.id);
  expect(await inboxOf(f, assistant.id)).toEqual([
    expect.objectContaining({ id: item!.id, state: "handled" }),
  ]);
  expect(await f.db.select().from(agentWorkItems)).toEqual(workBefore);

  // topLevel and to.threadId name two places.
  const both = await rejection(
    asAssistant(f, assistant).reply({
      to: { conversationId: x.channel.id, threadId: asked.id },
      topLevel: true,
      body: "Where?",
    }),
  );
  expect(both).toBeInstanceOf(ValidationError);
});

test("acknowledge_item compares the revision, and repeating a handled acknowledgement changes nothing", async () => {
  const { assistant, items } = await dmItems(1);
  const itemId = items[0]!.id;
  const tools = asAssistant(f, assistant);

  const claimed = await tools.acknowledge({ itemId, state: "in_progress", expectedRevision: 1 });
  expect(claimed.item).toMatchObject({ state: "in_progress", revision: 2, handledAt: null });
  const stale = await rejection(
    tools.acknowledge({ itemId, state: "handled", expectedRevision: 1 }),
  );
  expect(stale).toBeInstanceOf(ConflictError);
  expect(stale.message).toContain("revision 2 with state in_progress");

  const handled = await tools.acknowledge({ itemId, state: "handled", expectedRevision: 2 });
  expect(handled.item).toMatchObject({
    state: "handled",
    revision: 3,
    handledAt: expect.any(String),
  });
  expect(await tools.acknowledge({ itemId, state: "handled", expectedRevision: 3 })).toEqual(
    handled,
  );
  expect(
    await rejection(tools.acknowledge({ itemId, state: "in_progress", expectedRevision: 3 })),
  ).toBeInstanceOf(ConflictError);
  expect(await inboxOf(f)).toEqual([expect.objectContaining({ state: "handled", revision: 3 })]);
});

test("an assistant cannot read or acknowledge another assistant's item", async () => {
  const { items } = await dmItems(1);
  const other = asAssistant(f, await externalAssistant(f, "alice", "Dots"));
  const itemId = items[0]!.id;
  expect(await other.getInbox({ state: "all" })).toEqual({ items: [], nextCursor: null });
  for (const call of [
    () => other.getItemContext(itemId),
    () => other.acknowledge({ itemId, state: "handled", expectedRevision: 1 }),
    () => other.reply({ itemId, body: "Not mine" }),
  ]) {
    const error = await rejection(call());
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("get_inbox");
  }
  expect(await inboxOf(f)).toEqual([expect.objectContaining({ state: "unhandled", revision: 1 })]);
});
