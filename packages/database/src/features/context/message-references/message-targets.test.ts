import { AccessDeniedError, ValidationError } from "../../../errors";
import { entities, member, messagingMessages, user, userAgents } from "../../../schema";
import { insertAgentActor } from "../../../testing/agent-work/agents";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { createAcceptedMessagingService } from "../../../testing/messaging";
import { explainAnalyze, planNodes, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { createContextService } from "../service";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const context = f.context;

const setup = () => contextConversation(f);

test("project discussions include task links while checking both work and conversation access", async () => {
  const { project, reply, root, repos, chat } = await setup();
  const task = await context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: reply.id,
    projectEntityId: project.entityId,
    title: "Milestone",
  });
  const publicChannel = await chat.createConversation({ kind: "channel", name: "Public updates" });
  const visible = await chat.sendMessage(publicChannel.id, `Review @[task:${task.entityId}]`);
  const otherProject = await repos.projects.create({ name: "Separate work" });
  await context().attach(visible.id, otherProject.entityId);
  await context().attach(root.id, project.entityId);
  const discussions = (await context().related(project.entityId)).messages!.items;
  expect(discussions.map((item) => item.messageId).sort()).toEqual(
    [reply.id, visible.id, root.id].sort(),
  );
  expect(discussions.find((item) => item.messageId === root.id)!.replyCount).toBe(1);
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await context("bob").related(project.entityId)).messages!.items).toMatchObject([
    { messageId: visible.id },
  ]);
  expect(await rejection(context("outsider", f.orgB).related(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, task.entityId));
  expect((await context().related(project.entityId)).messages!.items).toMatchObject([
    { messageId: root.id },
  ]);
});

test("project discussions include the thread roots of its tasks' own discussions", async () => {
  const { project, repos } = await setup();
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Draft" });
  const discussion = await repos.tasks.ensureDiscussion(task.entityId);
  const root = await f.messaging("alice").sendMessage(discussion, "Can we split this?");
  await f.messaging("alice").sendMessage(discussion, "Yes, I'll draft half.", root.id);
  const other = await repos.projects.create({ name: "Separate work" });
  const otherTask = await repos.tasks.create({ projectEntityId: other.entityId, title: "Other" });
  await f
    .messaging("alice")
    .sendMessage(await repos.tasks.ensureDiscussion(otherTask.entityId), "Elsewhere");
  expect((await context().related(project.entityId)).messages!.items).toMatchObject([
    { messageId: root.id, conversationId: discussion, purpose: "discussion", replyCount: 1 },
  ]);
  expect((await context().related(task.entityId)).messages!.items).toMatchObject([
    {
      messageId: root.id,
      conversationId: discussion,
      purpose: "discussion",
      discussionType: "task",
      replyCount: 1,
    },
  ]);
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await context("bob").related(project.entityId)).messages!.items).toHaveLength(1);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, task.entityId));
  expect((await context().related(project.entityId)).messages!.items).toEqual([]);
});

test("a long-lived project pages its discussions newest first across references and task threads", async () => {
  const { project, repos, chat, conversation } = await setup();
  const mentions = [];
  for (let index = 0; index < 100; index++)
    mentions.push(
      await chat.sendMessage(conversation.id, `${index} @[project:${project.entityId}]`),
    );
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Draft" });
  const discussion = await repos.tasks.ensureDiscussion(task.entityId);
  const newest = await f.messaging("alice").sendMessage(discussion, "Newest thread");
  const page = (cursor?: string) =>
    context().related(project.entityId, { group: "messages", limit: 100, cursor });
  const first = (await page()).messages!;
  expect(first.items.map((item) => item.messageId)).toEqual([
    newest.id,
    ...mentions
      .slice(1)
      .reverse()
      .map((message) => message.id),
  ]);
  expect(first.items[0]).toMatchObject({ purpose: "discussion", conversationName: "Draft" });
  const second = (await page(first.nextCursor!)).messages!;
  expect(second).toMatchObject({ items: [{ messageId: mentions[0]!.id }], nextCursor: null });
});

test("message targets retain timeline reaction and reply summaries for roots and replies, and mismatched conversations fail", async () => {
  const { chat, reply, root, conversation } = await setup();
  await chat.addMembers(conversation.id, ["bob@example.com"]);
  const bob = createAcceptedMessagingService(f.db, { userId: "bob", organizationId: f.orgA });
  await chat.toggleReaction(root.id, "👍");
  await bob.toggleReaction(root.id, "👍");
  await bob.toggleReaction(reply.id, "🎉");
  const [timelineRoot] = await chat.listMessages(conversation.id);
  const [timelineReply] = await chat.listMessages(conversation.id, root.id);
  expect(timelineRoot).toMatchObject({
    replyCount: 1,
    reactions: [{ emoji: "👍", count: 2, reacted: true }],
  });
  expect(timelineReply).toMatchObject({
    replyCount: 0,
    reactions: [{ emoji: "🎉", count: 1, reacted: false }],
  });
  const { db, queries } = recordQueries();
  const target = createContextService(db, { userId: "alice", organizationId: f.orgA });
  for (const message of [timelineRoot!, timelineReply!]) {
    queries.length = 0;
    // A root message is sent once: it is its own root.
    expect(await target.messageTarget(conversation.id, message.id)).toEqual(
      message === timelineRoot ? { message } : { message, root: timelineRoot! },
    );
    expect(queries.filter((query) => query.includes('from "messaging_reactions"'))).toHaveLength(1);
    expect(
      queries.filter(
        (query) => query.includes('from "messaging_messages"') && query.includes("count(*)"),
      ),
    ).toHaveLength(1);
    // Call messages show their call, which one batched read loads.
    expect(queries.filter((query) => query.includes('from "meeting_calls"'))).toHaveLength(1);
    expect(queries.length).toBeLessThanOrEqual(6);
  }
  await chat.toggleReaction(root.id, "👍");
  await bob.sendMessage(conversation.id, "Another reply", root.id);
  expect(await context().messageTarget(conversation.id, reply.id)).toMatchObject({
    root: { replyCount: 2, reactions: [{ emoji: "👍", count: 1, reacted: false }] },
    message: { replyCount: 0, reactions: [{ emoji: "🎉", count: 1, reacted: false }] },
  });
  expect(await rejection(context().messageTarget(crypto.randomUUID(), reply.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("batched message targets match single targets with constant reads and omit hidden, missing and mismatched ones", async () => {
  const { chat, reply, root, conversation } = await setup();
  const channel = await chat.createConversation({ kind: "channel", name: "Public targets" });
  const posts = [];
  for (let index = 0; index < 5; index++)
    posts.push(await chat.sendMessage(channel.id, `Post ${index}`));
  const publicReply = await chat.sendMessage(channel.id, "Public reply", posts[0]!.id);
  const targets = [
    { conversationId: conversation.id, messageId: reply.id },
    { conversationId: conversation.id, messageId: root.id },
    { conversationId: channel.id, messageId: publicReply.id },
    ...posts.map((post) => ({ conversationId: channel.id, messageId: post.id })),
  ];
  const denied = [
    { conversationId: channel.id, messageId: reply.id },
    { conversationId: conversation.id, messageId: crypto.randomUUID() },
  ];
  const { db, queries } = recordQueries();
  const service = createContextService(db, { userId: "alice", organizationId: f.orgA });
  const reads = async (input: typeof targets) => {
    queries.length = 0;
    const result = await service.messageTargets(input);
    return { result, count: queries.length };
  };
  const one = await reads(targets.slice(0, 1));
  const all = await reads([...targets, ...denied, targets[0]!]);
  expect(all.count).toBe(one.count);
  expect(all.count).toBe(6);
  const singles = [];
  for (const target of targets)
    singles.push(await context().messageTarget(target.conversationId, target.messageId));
  expect(all.result).toEqual(singles);
  expect(one.result).toEqual(singles.slice(0, 1));
  expect((await context("bob").messageTargets(targets)).map((target) => target.message.id)).toEqual(
    [publicReply.id, ...posts.map((post) => post.id)],
  );
  expect(await context("bob").messageTargets(targets.slice(0, 2))).toEqual([]);
  expect(await context().messageTargets([])).toEqual([]);
  expect(
    await rejection(context().messageTargets(Array.from({ length: 51 }, () => targets[0]!))),
  ).toBeInstanceOf(ValidationError);
});

test("a link to a moved thread finds its new channel, only for people who can read it", async () => {
  const { chat, reply, root, conversation } = await setup();
  const destination = await chat.createConversation({
    kind: "channel",
    name: "Moved here",
    private: true,
  });
  await chat.moveThread(root.id, destination.id);

  // The old link names the thread's old channel; its target no longer matches.
  expect(await rejection(context().messageTarget(conversation.id, reply.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await context().messageLocation(reply.id)).toEqual({
    conversationId: destination.id,
    threadId: root.id,
  });
  expect(await context().messageLocation(root.id)).toEqual({
    conversationId: destination.id,
    threadId: null,
  });
  expect(await rejection(context("bob").messageLocation(reply.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await chat.deleteMessage(reply.id);
  expect(await rejection(context().messageLocation(reply.id))).toBeInstanceOf(AccessDeniedError);
});

test("related discussions use current human names for local and partner authors", async () => {
  const { chat, conversation, root, project } = await setup();
  await chat.addMembers(conversation.id, ["outside@example.com"]);
  const reply = await createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  }).sendMessage(conversation.id, "Partner reply", root.id);
  await context().attach(root.id, project.entityId);
  await context().attach(reply.id, project.entityId);
  await f.db.update(user).set({ name: "Alice renamed" }).where(eq(user.id, "alice"));
  await f.db.update(user).set({ name: "Partner renamed" }).where(eq(user.id, "outsider"));
  expect(
    (await context().related(project.entityId)).messages!.items.map((row) => ({
      messageId: row.messageId,
      authorName: row.authorName,
      authorType: row.authorType,
    })),
  ).toEqual([
    { messageId: reply.id, authorName: "Partner renamed", authorType: "human" },
    { messageId: root.id, authorName: "Alice renamed", authorType: "human" },
  ]);
});

test("message targets use current human names for the root and partner reply", async () => {
  const { chat, conversation, root } = await setup();
  await chat.addMembers(conversation.id, ["outside@example.com"]);
  const reply = await createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  }).sendMessage(conversation.id, "Partner reply", root.id);
  await f.db.update(user).set({ name: "Alice renamed" }).where(eq(user.id, "alice"));
  await f.db.update(user).set({ name: "Partner renamed" }).where(eq(user.id, "outsider"));
  expect(await context().messageTarget(conversation.id, reply.id)).toMatchObject({
    root: { id: root.id, authorName: "Alice renamed", authorType: "human", authorExternal: false },
    message: {
      id: reply.id,
      authorName: "Partner renamed",
      authorType: "human",
      authorExternal: true,
    },
  });
});

test("related discussions and message targets retain agent attribution after owner rename", async () => {
  const { chat, project } = await setup();
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Research",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  const actor = await insertAgentActor(f.db, {
    organizationId: f.orgA,
    userAgentId: agent!.id,
  });
  const conversation = await chat.createConversation({ kind: "channel", name: "Agent discussion" });
  const agentChat = createAcceptedMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: actor.entityId,
  });
  const root = await chat.sendMessage(conversation.id, "Owner root");
  const reply = await agentChat.sendMessage(conversation.id, "Agent reply", root.id);
  await context().attach(reply.id, project.entityId);
  await f.db.update(user).set({ name: "Alice renamed" }).where(eq(user.id, "alice"));
  const attribution = { authorName: "Research", authorType: "agent" };
  expect((await context().related(project.entityId)).messages!.items).toMatchObject([
    { messageId: reply.id, ...attribution },
  ]);
  expect(await context().messageTarget(conversation.id, reply.id)).toMatchObject({
    root: { id: root.id, authorName: "Alice renamed", authorType: "human" },
    message: { id: reply.id, ...attribution, authorExternal: false },
  });
});

test("linked message targets classify root and reply authors by current viewer membership", async () => {
  const { chat, conversation, root } = await setup();
  await chat.addMembers(conversation.id, ["outside@example.com"]);
  const partner = createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  });
  const reply = await partner.sendMessage(conversation.id, "Partner reply", root.id);
  expect(await context().messageTarget(conversation.id, reply.id)).toMatchObject({
    message: { id: reply.id, authorExternal: true },
    root: { id: root.id, authorExternal: false },
  });
  expect(await context("outsider", f.orgB).messageTarget(conversation.id, reply.id)).toMatchObject({
    message: { id: reply.id, authorExternal: false },
    root: { id: root.id, authorExternal: true },
  });
  await f.db
    .insert(member)
    .values({ id: "outsider-a", userId: "outsider", organizationId: f.orgA });
  expect(await context().messageTarget(conversation.id, reply.id)).toMatchObject({
    message: { id: reply.id, authorExternal: false },
    root: { id: root.id, authorExternal: false },
  });
  expect(await rejection(context("bob").messageTarget(conversation.id, reply.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("message targets hydrate replies via primary-key lookups with constant SQL shape at scale", async () => {
  const { chat, conversation, root, reply } = await setup();
  const secondChannel = await chat.createConversation({ kind: "channel", name: "Large archive" });
  const secondRoot = await chat.sendMessage(secondChannel.id, "Second root");
  const secondReply = await chat.sendMessage(secondChannel.id, "Second reply", secondRoot.id);
  const thirdReply = await chat.sendMessage(conversation.id, "Third reply", root.id);
  const deletedReply = await chat.sendMessage(conversation.id, "Deleted reply", root.id);
  await chat.deleteMessage(deletedReply.id);

  // Populate 1,200 unrelated messages so a full scan of messaging_messages is unmistakable.
  await f.db.insert(messagingMessages).values(
    Array.from({ length: 1200 }, (_, index) => ({
      conversationId: secondChannel.id,
      authorActorEntityId: f.alice,
      authorOrganizationId: f.orgA,
      body: `Background message ${index}`,
    })),
  );
  await f.db.execute(sql`ANALYZE messaging_messages`);

  const recorded = recordQueries();
  const service = createContextService(recorded.db, { userId: "alice", organizationId: f.orgA });
  const findHydrationStatement = () => {
    const index = recorded.queries.findIndex(
      (query) =>
        query.includes('from "messaging_messages"') && query.includes('"messaging_conversations"'),
    );
    expect(index).toBeGreaterThanOrEqual(0);
    return { query: recorded.queries[index]!, parameters: recorded.parameters[index]! };
  };

  // Hydrating 3 reply targets must use PK index lookups on messaging_messages, never scanning the 1,200 background rows.
  recorded.queries.length = 0;
  recorded.parameters.length = 0;
  const threeReplies = [
    { conversationId: conversation.id, messageId: reply.id },
    { conversationId: secondChannel.id, messageId: secondReply.id },
    { conversationId: conversation.id, messageId: thirdReply.id },
  ];
  const replyResult = await service.messageTargets(threeReplies);
  expect(replyResult).toMatchObject([
    { message: { id: reply.id }, root: { id: root.id } },
    { message: { id: secondReply.id }, root: { id: secondRoot.id } },
    { message: { id: thirdReply.id }, root: { id: root.id } },
  ]);
  const statement = findHydrationStatement();
  const plan = await explainAnalyze(statement.query, statement.parameters);
  const messageScans = planNodes(plan).filter(
    (node) => node["Relation Name"] === "messaging_messages",
  );
  expect(messageScans.length).toBeGreaterThan(0);
  for (const scan of messageScans) {
    expect(scan["Node Type"]).not.toBe("Seq Scan");
    expect(scan["Node Type"]).toMatch(/^Index/);
    expect(scan["Rows Removed by Filter"] ?? 0).toBe(0);
  }
  const outerScan = messageScans.find((scan) => scan.Alias === "messaging_messages");
  expect(outerScan).toBeDefined();
  expect(outerScan!["Node Type"]).toBe("Index Scan");
  expect(outerScan!["Index Name"]).toBe("messaging_messages_pkey");
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "messaging_messages")).toBeLessThan(
    20,
  );
  expect((plan["Shared Hit Blocks"] ?? 0) + (plan["Shared Read Blocks"] ?? 0)).toBeLessThan(200);

  // 1 target vs 5 targets must produce the exact same parameterized SQL text (O(1) statement variants).
  recorded.queries.length = 0;
  recorded.parameters.length = 0;
  const oneResult = await service.messageTargets([
    { conversationId: conversation.id, messageId: reply.id },
  ]);
  const oneStatement = findHydrationStatement();
  expect(oneResult).toMatchObject([{ message: { id: reply.id }, root: { id: root.id } }]);

  const fiveTargets = [
    { conversationId: conversation.id, messageId: reply.id },
    { conversationId: secondChannel.id, messageId: secondReply.id },
    { conversationId: conversation.id, messageId: thirdReply.id },
    { conversationId: conversation.id, messageId: root.id },
    { conversationId: conversation.id, messageId: deletedReply.id },
  ];
  recorded.queries.length = 0;
  recorded.parameters.length = 0;
  const fiveResult = await service.messageTargets(fiveTargets);
  const fiveStatement = findHydrationStatement();
  expect(fiveResult.map((item) => item.message.id)).toEqual(
    fiveTargets.map((target) => target.messageId),
  );
  expect(fiveResult[4]).toMatchObject({
    message: { id: deletedReply.id, body: "" },
    root: { id: root.id },
  });
  expect(fiveStatement.query).toBe(oneStatement.query);
  expect(fiveStatement.parameters.length).toBe(oneStatement.parameters.length);
});
