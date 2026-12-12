import { sessionKeys } from "@substrate/contracts/agent-work";

import {
  agentRequests,
  agentSessions,
  agentWorkItems,
  messagingMessages,
} from "../../../../schema";
import { agentWorkFixture } from "../../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { dmTurn, threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { createMessagingService } from "../../../messaging/service";
import { claimThreadReply } from "./decision";
import { routeMessage } from "./router";
import { expect, test } from "bun:test";
import { asc, eq } from "drizzle-orm";

const f = setupDatabase();

test("a targeted choice ignores quoted mentions and a leading mention of the questioner", async () => {
  const { alice, agent, call } = await agentWorkFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "Planning" });
  await alice.addAgent(channel.id, agent.agentId);
  const root = await alice.sendMessage(channel.id, "Release");
  const question = await call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Ship?",
      ask: { question: "Ship?", options: [{ label: "Yes" }, { label: "No" }], allowCustom: false },
    },
    threadTurn(channel.id, root.id),
  );
  const mention = `@[agent:${agent.actorId}]`;
  await alice.sendMessage(
    channel.id,
    `> ${mention} No\n${mention}: Yes`,
    root.id,
    crypto.randomUUID(),
    [],
    question.messageId,
  );
  const [request] = await f.db
    .select()
    .from(agentRequests)
    .where(eq(agentRequests.id, question.questionId!));
  expect(request?.response).toEqual({ type: "questions", answers: { answer: ["Yes"] } });
  expect((await wakes()).map((entry) => entry.sourceRef.source)).toEqual(["answer"]);
});

test("a short targeted answer supersedes a pending decision without approving a proposal", async () => {
  const { alice, agent, agentIdentity, dm, call, propose } = await agentWorkFixture(f);
  const editor = await ownedAgent(f, "alice", "Editor");
  const channel = await alice.createConversation({ kind: "channel", name: "Review" });
  for (const member of [agent, editor]) await alice.addAgent(channel.id, member.agentId);
  const root = await alice.sendMessage(channel.id, "Release");
  const proposal = await propose(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Announcement",
      to: { conversationId: channel.id, threadId: root.id },
    },
    dmTurn(dm.id, "unattended"),
  );
  const question = await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Ready?", ask: { question: "Ready?" } },
    threadTurn(channel.id, root.id),
  );
  const other = await createMessagingService(f.db, {
    ...agentIdentity,
    actorEntityId: editor.actorId,
  }).sendMessage(channel.id, "Should I edit it?", root.id);
  await alice.sendMessage(channel.id, "Yes", root.id);
  const pending = await claimThreadReply(f.db);
  expect(pending?.packet?.agents).toHaveLength(2);
  const context = { sourceRef: { source: "thread_context", messageIds: [other.id] } };
  expect(await wakes()).toMatchObject([context]);
  const requestId = crypto.randomUUID();
  const answer = () =>
    alice.sendMessage(channel.id, "Yes", root.id, requestId, [], question.messageId);
  await answer();
  await answer();
  await pending!.complete(0);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await wakes()).toMatchObject([
    context,
    {
      sessionKey: sessionKeys.thread(root.id),
      sourceRef: { source: "answer", requestId: question.questionId },
    },
  ]);
  const requests = await f.db.select().from(agentRequests);
  expect(requests.find((row) => row.id === question.questionId)?.response).toEqual({
    type: "questions",
    answers: { answer: ["Yes"] },
  });
  expect(requests.find((row) => row.id === proposal)).toMatchObject({
    status: "pending",
    response: null,
  });
});

test("a targeted owner answer in a shared thread settles only its anchored question", async () => {
  const { alice, bob, call } = await agentWorkFixture(f);
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Planning",
    emails: ["bob@example.com"],
  });
  const root = await alice.sendMessage(channel.id, "Release");
  const question = await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Ship?", ask: { question: "Ship?" } },
    threadTurn(channel.id, root.id),
  );
  await bob.sendMessage(channel.id, "No", root.id, crypto.randomUUID(), [], question.messageId);
  expect(await wakes()).toEqual([]);
  await alice.sendMessage(channel.id, "Yes", root.id, crypto.randomUUID(), [], question.messageId);
  const entries = await wakes();
  expect(entries.map((entry) => entry.sourceRef)).toEqual([
    expect.objectContaining({ source: "answer", requestId: question.questionId }),
  ]);
});

const wakes = () =>
  f.db
    .select({
      sessionKey: agentSessions.key,
      dedupeKey: agentWorkItems.dedupeKey,
      sourceRef: agentWorkItems.sourceRef,
    })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id));

test("DM messages admit work in one session per conversation, once per message", async () => {
  const { alice, dm } = await agentWorkFixture(f);
  const sent = await (
    await f.forSession("alice")
  ).messaging.sendMessage(dm.id, "Summarize the roadmap");
  const first = sent.result;
  expect(sent.hints).toContainEqual({
    audience: ["user", "alice"],
    domain: "agent-work",
    workOrganizationId: f.orgA,
  });
  const reply = await alice.sendMessage(dm.id, "Include risks", first.id);
  expect(await wakes()).toEqual([
    {
      sessionKey: sessionKeys.dm(dm.id),
      dedupeKey: `msg:${first.id}`,
      sourceRef: {
        source: "owner_message",
        messageId: first.id,
        reason: "direct_message",
        conversationId: dm.id,
        threadId: null,
      },
    },
    {
      sessionKey: sessionKeys.dm(dm.id),
      dedupeKey: `msg:${reply.id}`,
      sourceRef: {
        source: "owner_message",
        messageId: reply.id,
        reason: "direct_message",
        conversationId: dm.id,
        threadId: first.id,
      },
    },
  ]);

  const [row] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, first.id));
  expect(
    await routeMessage(f.db, { userId: "alice", organizationId: f.orgA }, row!, "agent_dm", false),
  ).toEqual([]);
  expect(await wakes()).toHaveLength(2);
});

test("only the owner's own messages start work; agent messages never do", async () => {
  const { agent, alice, bob, agentIdentity } = await agentWorkFixture(f);
  const channel = await alice.createConversation({
    kind: "channel",
    name: "planning",
    emails: ["bob@example.com"],
  });
  await alice.addAgent(channel.id, agent.agentId);
  const mention = `@[agent:${agent.actorId}]`;
  const root = await bob.sendMessage(channel.id, `${mention} do my work`);
  await createMessagingService(f.db, agentIdentity).sendMessage(
    channel.id,
    `${mention} loop`,
    root.id,
  );
  await alice.sendMessage(channel.id, "no mention");
  await alice.sendMessage(channel.id, `> ${mention} old request\nThis is quoted history.`);
  await alice.sendMessage(channel.id, `Example syntax: \`${mention}\``);
  await alice.sendMessage(channel.id, `\`\`\`\n${mention}\n\`\`\``);
  expect(await wakes()).toEqual([]);

  const asked = await alice.sendMessage(channel.id, `${mention} draft the brief`);
  expect(await wakes()).toEqual([
    {
      sessionKey: sessionKeys.thread(asked.id),
      dedupeKey: `msg:${asked.id}`,
      sourceRef: {
        source: "owner_message",
        messageId: asked.id,
        reason: "mention",
        conversationId: channel.id,
        threadId: null,
      },
    },
  ]);
});

test("thread membership alone is quiet; the sole participating agent receives owner replies", async () => {
  const { agent, alice, call } = await agentWorkFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  await alice.addAgent(channel.id, agent.agentId);
  const root = await alice.sendMessage(channel.id, "Launch plan");
  await alice.sendMessage(channel.id, "before the agent worked", root.id);
  expect(await wakes()).toEqual([]);

  await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Here is a draft" },
    threadTurn(channel.id, root.id),
  );
  const followUp = await alice.sendMessage(channel.id, "and also this", root.id);
  expect(await wakes()).toEqual([
    expect.objectContaining({
      sourceRef: expect.objectContaining({ source: "owner_message", messageId: followUp.id }),
    }),
  ]);
  const later = await alice.sendMessage(
    channel.id,
    `@[agent:${agent.actorId}] revise the draft`,
    root.id,
  );
  expect((await wakes()).at(-1)).toEqual({
    sessionKey: sessionKeys.thread(root.id),
    dedupeKey: `msg:${later.id}`,
    sourceRef: {
      source: "owner_message",
      messageId: later.id,
      reason: "mention",
      conversationId: channel.id,
      threadId: root.id,
    },
  });

  await alice.sendMessage(channel.id, "one more", root.id);
  expect((await wakes()).filter((item) => item.sourceRef.source === "owner_message")).toHaveLength(
    3,
  );
});
