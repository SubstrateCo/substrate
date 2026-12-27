import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError } from "../../../errors";
import {
  member,
  agentWorkItems,
  messageEntityReferences,
  messagingMessages,
  messagingParticipants,
} from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { contextFor, executeCommittedTool, turn, fixture, setCreatedAt } = executionFixture(f);

test("MCP discussion replies preserve provenance, references and notification hints without wakes", async () => {
  const { identity, project, call, actor, human } = await fixture();
  const repos = await f.forSession("alice");
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const { result: task } = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Mention",
  });
  const body = `Hello @[person:${f.bob}] about @[task:${task.entityId}]`;
  const discussionId = (await repos.tasks.ensureDiscussion(task.entityId)).result;
  const root = await human.sendMessage(discussionId, "Discuss here");
  const mcp = await executeCommittedTool(
    f.db,
    identity,
    "reply",
    {
      to: { recordId: task.entityId, threadId: root.id },
      body,
      requestId: crypto.randomUUID(),
    },
    turn,
  );
  const sent = mcp.result.output;
  expect((await call("read_thread", { messageId: root.id })).replies.items).toMatchObject([
    { id: sent.messageId, author: { id: actor.entityId }, body },
  ]);
  const [stored] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, sent.messageId));
  expect(stored).toMatchObject({
    originTurnId: (await contextFor(identity, turn)).turnId,
    authorActorEntityId: actor.entityId,
  });
  expect(
    await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.messageId, sent.messageId)),
  ).toEqual([
    expect.objectContaining({
      entityId: task.entityId,
      purpose: "mention",
      createdByActorEntityId: actor.entityId,
    }),
  ]);
  expect(await f.db.select().from(agentWorkItems)).toEqual([]);
  expect(mcp.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "notifications",
  });
});

test("record discussion replies need comment access, keep one discussion and recheck access on replay", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Discussion permissions" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Shared task" });
  const discussionId = await bob.tasks.ensureDiscussion(task.entityId);
  const root = await f.messaging("bob").sendMessage(discussionId, "Discuss here");
  const reply = {
    requestId: crypto.randomUUID(),
    to: { recordId: task.entityId, threadId: root.id },
    body: "Discuss",
  };
  expect(await rejection(call("reply", reply))).toBeInstanceOf(AccessDeniedError);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  expect(await rejection(call("reply", reply))).toBeInstanceOf(AccessDeniedError);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "comment",
  });
  const sent = await call("reply", reply);
  const { conversationId } = sent;
  const again = await call("reply", {
    ...reply,
    requestId: crypto.randomUUID(),
    body: "Discuss more",
  });
  expect(again.conversationId).toBe(conversationId);
  expect(
    detail("task", await call("get_records", { recordId: task.entityId })).discussionConversationId,
  ).toBe(conversationId);
  const thread = await call("reply", {
    ...reply,
    requestId: crypto.randomUUID(),
    to: { conversationId, threadId: root.id },
    body: "A reply",
  });
  expect(
    (await call("read_thread", { messageId: sent.messageId })).replies.items.map(
      (message) => message.id,
    ),
  ).toEqual([sent.messageId, again.messageId, thread.messageId]);
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(await rejection(call("read_conversation", { conversationId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(call("reply", reply))).toBeInstanceOf(AccessDeniedError);
});

test("read_conversation shows older threads with replies in the window, with one cursor", async () => {
  const { human, call } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  const old = await human.sendMessage(channel.id, "old root");
  await setCreatedAt(old.id, "2026-11-06T12:00:00Z");
  const reply = await human.sendMessage(channel.id, "today's reply", old.id);
  await setCreatedAt(reply.id, "2026-11-07T15:00:00Z");
  for (const [body, createdAt] of [
    ["before", "2026-11-06T23:59:59Z"],
    ["start", "2026-11-07T00:00:00Z"],
    ["middle", "2026-11-07T12:00:00Z"],
    ["end", "2026-11-08T00:00:00Z"],
  ] as const)
    await setCreatedAt((await human.sendMessage(channel.id, body)).id, createdAt);
  const input = {
    conversationId: channel.id,
    since: "2026-11-07T00:00:00Z",
    until: "2026-11-08T00:00:00Z",
    limit: 2,
  };
  const first = await call("read_conversation", input);
  expect(first.items.map((item) => [item.text, item.includedBecause])).toEqual([
    ["old root", "thread_activity"],
    ["middle", "posted"],
  ]);
  expect(first.items[0]).toMatchObject({ replyCount: 1, truncated: false });
  const second = await call("read_conversation", { ...input, cursor: first.nextCursor });
  expect(second.items.map((item) => item.text)).toEqual(["start"]);
  expect(second.nextCursor).toBeNull();
  expect(
    await rejection(
      call("read_conversation", {
        ...input,
        since: "2026-11-06T00:00:00Z",
        cursor: first.nextCursor,
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("cursor") });
  expect(
    (await call("list_conversations", { activeSince: input.since })).items.map((item) => item.id),
  ).toEqual([channel.id]);
});

test("conversation pages never repeat a conversation or a thread that moves up", async () => {
  const { human, call } = await fixture();
  const names = ["first", "second", "third"];
  const channels = [];
  for (const [index, name] of names.entries()) {
    const channel = await human.createConversation({ kind: "channel", name });
    const root = await human.sendMessage(channel.id, name);
    await setCreatedAt(root.id, `2026-11-0${index + 1}T00:00:00Z`);
    channels.push({ channel, root });
  }
  const [first] = channels;
  const listed = await call("list_conversations", { limit: 1 });
  expect(listed.items.map((item) => item.name)).toEqual(["third"]);
  await human.sendMessage(first!.channel.id, "new activity");
  const rest = await call("list_conversations", { limit: 1, cursor: listed.nextCursor });
  expect(rest.items.map((item) => item.name)).toEqual(["second"]);

  const general = await human.createConversation({ kind: "channel", name: "general" });
  const roots = [];
  for (const [index, body] of ["a", "b", "c"].entries()) {
    const root = await human.sendMessage(general.id, body);
    await setCreatedAt(root.id, `2026-11-0${index + 1}T00:00:00Z`);
    roots.push(root);
  }
  const page = await call("read_conversation", { conversationId: general.id, limit: 1 });
  expect(page.items.map((item) => item.text)).toEqual(["c"]);
  await human.sendMessage(general.id, "a reply moves a up", roots[0]!.id);
  const next = await call("read_conversation", {
    conversationId: general.id,
    limit: 1,
    cursor: page.nextCursor,
  });
  expect(next.items.map((item) => item.text)).toEqual(["b"]);
});

test("conversations are named after other participants and sorted by latest activity", async () => {
  const { human, call } = await fixture();
  const dm = await human.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const channel = await human.createConversation({ kind: "channel", name: "general" });
  await setCreatedAt((await human.sendMessage(channel.id, "older")).id, "2026-11-06T00:00:00Z");
  await setCreatedAt((await human.sendMessage(dm.id, "newer")).id, "2026-11-07T00:00:00Z");
  expect((await call("list_conversations", {})).items.map((item) => item.name)).toEqual([
    "Bob",
    "general",
  ]);
});

test("conversation names leave out partners who have not consented", async () => {
  const { human, call, agentId } = await fixture();
  const group = await human.createConversation({
    kind: "group",
    emails: ["bob@example.com"],
    agentIds: [agentId],
  });
  await f.db.insert(messagingParticipants).values({
    conversationId: group.id,
    organizationId: f.orgB,
    actorEntityId: f.outsider,
    actorType: "human",
  });
  expect((await call("list_conversations", {})).items).toMatchObject([{ name: "Bob" }]);
});
