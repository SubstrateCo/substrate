import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { sessionKeys, staleProposalError } from "@substrate/contracts/agent-work";

import { RepositoryContext } from "../../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../../errors";
import {
  agentRequests,
  agentRoutines,
  agentSessions,
  agentTurnSourceMessages,
} from "../../../../schema";
import { ownerAgentWork } from "../../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../../testing/agent-work/mcp";
import { dmTurn, threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../../testing/locks";
import { rejection } from "../../../../testing/rejection";
import { createMessagingService } from "../../service";
import { messagePlaces, moveMessages } from "./message-moves";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
type Move = Omit<McpInput<"move_messages">, "requestId">;

async function moveFixture() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const propose = (input: Move) =>
    fixture.pending("move_messages", { requestId: crypto.randomUUID(), ...input }, turn);
  const approve = async (proposalId: string) =>
    (await work.approveProposal(proposalId)).result.outcome;
  const move = async (input: Move) => approve(await propose(input));
  const channel = await fixture.alice.createConversation({ kind: "channel", name: "launch" });
  return { ...fixture, propose, approve, move, channel };
}

const places = (ids: string[]) => messagePlaces(f.db, ids);

test("a reply committed after move planning keeps its root out of another thread", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "late-reply" });
  const root = await alice.sendMessage(channel.id, "Root");
  const destination = await alice.sendMessage(channel.id, "Destination");
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const replying = f.db.transaction(async (tx) => {
    const reply = await createMessagingService(tx, {
      userId: "bob",
      organizationId: f.orgA,
    }).sendMessage(channel.id, "Committed while moving", root.id);
    held.resolve(await backendOf(tx));
    await release.promise;
    return reply;
  });
  let moved: Promise<Error> | undefined;
  try {
    const holder = await held.promise;
    moved = rejection(
      f.db.transaction((tx) =>
        moveMessages(
          new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
          { userId: "alice", organizationId: f.orgA },
          { messageIds: [root.id], to: "thread", threadId: destination.id },
        ),
      ),
    );
    await untilBlockedBy(holder, moved);
  } finally {
    release.resolve();
    await replying;
  }
  const error = await moved;
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe(
    "A message that has replies cannot move into a thread. Move its replies first.",
  );
  const reply = await replying;
  expect(await places([root.id, reply.id, destination.id])).toEqual({
    [root.id]: null,
    [reply.id]: root.id,
    [destination.id]: null,
  });
});

test("agent replies move to the top level and start new threads like any message", async () => {
  const { alice, channel, call, move } = await moveFixture();
  const root = await alice.sendMessage(channel.id, "Question");
  const sent = await call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Answer",
      to: { conversationId: channel.id, threadId: root.id },
    },
    threadTurn(channel.id, root.id),
  );
  const followUp = await alice.sendMessage(channel.id, "More", root.id);
  await move({ messageIds: [sent.messageId, followUp.id], to: "new_thread" });
  expect(await places([sent.messageId, followUp.id])).toEqual({
    [sent.messageId]: null,
    [followUp.id]: sent.messageId,
  });
});

test("an approved move takes messages into new and existing threads and back to the top level", async () => {
  const { alice, bob, channel, move } = await moveFixture();
  const plan = await alice.sendMessage(channel.id, "Launch plan");
  const pricing = await bob.sendMessage(channel.id, "Off topic: pricing for tier 2?");
  const answer = await alice.sendMessage(channel.id, "Tier 2 stays at $20");
  const other = await alice.sendMessage(channel.id, "Other topic");

  const started = await move({ messageIds: [answer.id, pricing.id], to: "new_thread" });
  expect(started).toMatchObject({
    status: "executed",
    receipt: { kind: "message", conversationId: channel.id, threadId: pricing.id },
  });
  expect(await places([plan.id, pricing.id, answer.id])).toEqual({
    [plan.id]: null,
    [pricing.id]: null,
    [answer.id]: pricing.id,
  });
  const timeline = await alice.listMessages(channel.id);
  expect(timeline.map((message) => message.id)).toEqual([plan.id, pricing.id, other.id]);
  expect(timeline.find((message) => message.id === pricing.id)?.replyCount).toBe(1);

  await move({ messageIds: [other.id], to: "thread", threadId: pricing.id });
  expect((await alice.listMessages(channel.id, pricing.id)).map((message) => message.id)).toEqual([
    answer.id,
    other.id,
  ]);

  await move({ messageIds: [other.id, answer.id], to: "new_thread" });
  expect(await places([answer.id, other.id])).toEqual({ [answer.id]: null, [other.id]: answer.id });

  const back = await move({ messageIds: [other.id], to: "top_level" });
  expect(back).toMatchObject({ status: "executed", receipt: { threadId: null } });
  expect(await places([other.id])).toEqual({ [other.id]: null });
  expect(await alice.listMessages(channel.id, answer.id)).toEqual([]);
});

test("a move must stay in one place of one conversation, and a refused move waits for no one", async () => {
  const { alice, channel, propose } = await moveFixture();
  const elsewhere = await alice.createConversation({ kind: "channel", name: "elsewhere" });
  const root = await alice.sendMessage(channel.id, "Root");
  const reply = await alice.sendMessage(channel.id, "Reply", root.id);
  const loose = await alice.sendMessage(channel.id, "Loose");
  const deleted = await alice.sendMessage(channel.id, "Gone");
  await alice.deleteMessage(deleted.id);
  const foreign = await alice.sendMessage(elsewhere.id, "Foreign");

  const refused = async (input: Move, text: string) => {
    const error = await rejection(propose(input));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain(text);
  };
  await refused({ messageIds: [loose.id, foreign.id], to: "new_thread" }, "one conversation");
  await refused(
    { messageIds: [loose.id], to: "thread", threadId: foreign.id },
    "same conversation",
  );
  await refused({ messageIds: [loose.id, reply.id], to: "top_level" }, "same place");
  await refused({ messageIds: [root.id], to: "thread", threadId: loose.id }, "has replies");
  expect(
    await rejection(propose({ messageIds: [deleted.id, loose.id], to: "new_thread" })),
  ).toBeInstanceOf(AccessDeniedError);
  await refused({ messageIds: [loose.id], to: "thread" }, "Set threadId");
  await refused({ messageIds: [loose.id], to: "new_thread" }, "at least two messages");
  await refused({ messageIds: [loose.id], to: "top_level" }, "already at the top level");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("approval fails as stale when a message moved after the agent proposed", async () => {
  const { alice, channel, propose, approve } = await moveFixture();
  const first = await alice.sendMessage(channel.id, "First thread");
  const second = await alice.sendMessage(channel.id, "Second thread");
  const loose = await alice.sendMessage(channel.id, "Where does this go?");
  const intoFirst = await propose({ messageIds: [loose.id], to: "thread", threadId: first.id });
  const intoSecond = await propose({ messageIds: [loose.id], to: "thread", threadId: second.id });

  expect(await approve(intoSecond)).toMatchObject({ status: "executed" });
  expect(await approve(intoFirst)).toEqual({ status: "failed", error: staleProposalError });
  expect(await places([loose.id])).toEqual({ [loose.id]: second.id });
});

test("an approved channel move takes the whole thread and names its new place", async () => {
  const { alice, bob, channel, move } = await moveFixture();
  const destination = await alice.createConversation({ kind: "channel", name: "pricing" });
  const root = await alice.sendMessage(channel.id, "Pricing for tier 2?");
  const reply = await bob.sendMessage(channel.id, "Tier 2 stays at $20", root.id);
  const other = await alice.sendMessage(channel.id, "Other topic");

  expect(
    await move({ messageIds: [root.id], to: "channel", conversationId: destination.id }),
  ).toMatchObject({
    status: "executed",
    receipt: { kind: "message", id: root.id, conversationId: destination.id, threadId: null },
  });
  expect((await alice.listMessages(destination.id)).map((message) => message.id)).toEqual([
    root.id,
  ]);
  expect((await alice.listMessages(destination.id, root.id)).map((message) => message.id)).toEqual([
    reply.id,
  ]);
  expect((await alice.listMessages(channel.id)).map((message) => message.id)).toEqual([other.id]);
});

test("a channel move names a channel and only top-level messages", async () => {
  const { alice, channel, propose } = await moveFixture();
  const destination = await alice.createConversation({ kind: "channel", name: "pricing" });
  const root = await alice.sendMessage(channel.id, "Root");
  const reply = await alice.sendMessage(channel.id, "Reply", root.id);
  const refused = async (input: Move, text: string) => {
    const error = await rejection(propose(input));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain(text);
  };
  await refused({ messageIds: [root.id], to: "channel" }, "Set conversationId");
  await refused(
    { messageIds: [reply.id], to: "channel", conversationId: destination.id },
    "top-level",
  );
  await refused(
    { messageIds: [reply.id], to: "top_level", conversationId: destination.id },
    "Leave out conversationId",
  );
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("approval fails as stale when the thread moved to another channel after the agent proposed", async () => {
  const { alice, channel, propose, approve } = await moveFixture();
  const first = await alice.createConversation({ kind: "channel", name: "first" });
  const second = await alice.createConversation({ kind: "channel", name: "second" });
  const root = await alice.sendMessage(channel.id, "Where does this go?");
  const toFirst = await propose({ messageIds: [root.id], to: "channel", conversationId: first.id });
  const toSecond = await propose({
    messageIds: [root.id],
    to: "channel",
    conversationId: second.id,
  });

  expect(await approve(toFirst)).toMatchObject({ status: "executed" });
  expect(await approve(toSecond)).toEqual({ status: "failed", error: staleProposalError });
  expect((await alice.listMessages(first.id)).map((message) => message.id)).toEqual([root.id]);
});

test("agent work in a thread moves with it: sessions, requests, routines and turn sources", async () => {
  const { agent, alice, channel, move, turn, pending } = await moveFixture();
  const destination = await alice.createConversation({ kind: "channel", name: "pricing" });
  const root = await alice.sendMessage(channel.id, "Agent, look at this");
  const reply = await alice.sendMessage(channel.id, "More detail", root.id);
  const inThread = threadTurn(channel.id, root.id);
  const { turnId } = await turn(inThread);
  const requestId = await pending(
    "move_messages",
    { requestId: crypto.randomUUID(), messageIds: [reply.id], to: "top_level" },
    inThread,
  );
  await f.db
    .update(agentRequests)
    .set({ anchorMessageId: reply.id })
    .where(eq(agentRequests.id, requestId));
  await f.db.insert(agentTurnSourceMessages).values({
    organizationId: f.orgA,
    turnId,
    conversationId: channel.id,
    messageId: reply.id,
  });
  const [routine] = await f.db
    .insert(agentRoutines)
    .values({
      organizationId: f.orgA,
      userAgentId: agent.agentId,
      agentActorEntityId: agent.actorId,
      ownerUserId: "alice",
      name: "Digest",
      prompt: "Summarize the thread.",
      cron: "0 9 * * *",
      timezone: "UTC",
      destinationConversationId: channel.id,
      destinationThreadId: root.id,
    })
    .returning();

  expect(
    await move({ messageIds: [root.id], to: "channel", conversationId: destination.id }),
  ).toMatchObject({ status: "executed" });

  expect(
    await f.db
      .select({
        conversationId: agentSessions.originConversationId,
        threadId: agentSessions.originThreadId,
      })
      .from(agentSessions)
      .where(eq(agentSessions.key, sessionKeys.thread(root.id))),
  ).toEqual([{ conversationId: destination.id, threadId: root.id }]);
  expect(
    await f.db
      .select({
        conversationId: agentRequests.conversationId,
        threadId: agentRequests.threadId,
        anchorMessageId: agentRequests.anchorMessageId,
        status: agentRequests.status,
      })
      .from(agentRequests)
      .where(eq(agentRequests.id, requestId)),
  ).toEqual([
    {
      conversationId: destination.id,
      threadId: root.id,
      anchorMessageId: reply.id,
      status: "pending",
    },
  ]);
  expect(
    await f.db
      .select({
        conversationId: agentRoutines.destinationConversationId,
        threadId: agentRoutines.destinationThreadId,
      })
      .from(agentRoutines)
      .where(eq(agentRoutines.id, routine!.id)),
  ).toEqual([{ conversationId: destination.id, threadId: root.id }]);
  expect(
    await f.db
      .select({ conversationId: agentTurnSourceMessages.conversationId })
      .from(agentTurnSourceMessages)
      .where(eq(agentTurnSourceMessages.turnId, turnId)),
  ).toEqual([{ conversationId: destination.id }]);
});

test("a message that an agent works under cannot become a reply", async () => {
  const { alice, channel, propose, turn } = await moveFixture();
  const asked = await alice.sendMessage(channel.id, "Agent, look at this");
  const other = await alice.sendMessage(channel.id, "Other");
  await turn(threadTurn(channel.id, asked.id));

  const error = await rejection(
    propose({ messageIds: [asked.id], to: "thread", threadId: other.id }),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("An agent works in the thread");
});
