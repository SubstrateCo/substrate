import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { sessionKeys, staleProposalError } from "@substrate/contracts/agent-work";

import { organizationConnections } from "../../../../core/connections/schema";
import { RepositoryContext } from "../../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../../errors";
import {
  agentRequests,
  agentRoutines,
  agentSessions,
  agentTurnSourceMessages,
  member,
  user,
} from "../../../../schema";
import { ownerAgentWork } from "../../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../../testing/agent-work/mcp";
import { dmTurn, threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { backendOf, raceCommit, untilBlockedBy } from "../../../../testing/locks";
import { connectOrganizations } from "../../../../testing/messaging";
import { recordQueries } from "../../../../testing/queries";
import { rejection } from "../../../../testing/rejection";
import { directConversationId } from "../../conversations/direct-messages/direct-messages";
import { messagingThreadReadPositions } from "../../read-state/read-state.schema";
import { messagingMessages, messagingParticipants } from "../../schema";
import { createMessagingService } from "../../service";
import { createSharingService } from "../../sharing/service";
import { messagingThreadFollowers } from "../../threads/following.schema";
import { moveMessages } from "./message-moves";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();
type Move = Omit<McpInput<"move_messages">, "requestId">;

async function moveFixture() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const propose = (input: Move) =>
    fixture.propose("move_messages", { requestId: crypto.randomUUID(), ...input }, turn);
  const approve = async (proposalId: string) =>
    (await work.approveProposal(proposalId)).result.outcome;
  const move = async (input: Move) => approve(await propose(input));
  const channel = await fixture.alice.createConversation({ kind: "channel", name: "launch" });
  return { ...fixture, proposeCall: fixture.propose, propose, approve, move, channel };
}

async function places(ids: string[]) {
  const rows = await f.db
    .select({ id: messagingMessages.id, threadId: messagingMessages.threadId })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, ids));
  return Object.fromEntries(rows.map((row) => [row.id, row.threadId]));
}

test.each(["edit", "delete"])(
  "a transfer invalidates a pending %s in the original channel",
  async (operation) => {
    const { bob, channel, dm } = await moveFixture();
    const root = await bob.sendMessage(channel.id, "Original");
    const pending = raceCommit(
      (tx) =>
        moveMessages(
          new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
          { userId: "alice", organizationId: f.orgA },
          { messageIds: [root.id], to: "top_level", conversationId: dm.id },
        ),
      () =>
        operation === "edit" ? bob.editMessage(root.id, "Modified") : bob.deleteMessage(root.id),
    );
    expect(await rejection(pending)).toBeInstanceOf(AccessDeniedError);
    const [saved] = await f.db
      .select()
      .from(messagingMessages)
      .where(eq(messagingMessages.id, root.id));
    expect(saved).toMatchObject({ conversationId: dm.id, body: "Original", deletedAt: null });
  },
);

test("rethreading within a channel invalidates a delete authorized against the old thread", async () => {
  const { alice, channel } = await moveFixture();
  const root = await alice.sendMessage(channel.id, "Root");
  const reply = await alice.sendMessage(channel.id, "Reply", root.id);
  const pending = raceCommit(
    (tx) =>
      moveMessages(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
        { userId: "alice", organizationId: f.orgA },
        { messageIds: [reply.id], to: "top_level" },
      ),
    () => alice.deleteMessage(reply.id),
  );
  expect(await rejection(pending)).toBeInstanceOf(AccessDeniedError);
  expect((await alice.listMessages(channel.id)).map((row) => row.id)).toContain(reply.id);
});

test("transferred authors do not become DM recipients for either profile shortcut", async () => {
  await f.db
    .insert(user)
    .values({ id: "carol", name: "Carol", email: "carol@example.com", emailVerified: true });
  await f.db.insert(member).values({ id: "carol-a", userId: "carol", organizationId: f.orgA });
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "News",
    emails: ["carol@example.com"],
  });
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await f.messaging("carol").sendMessage(channel.id, "History");
  await alice.moveThread(root.id, dm.id);
  expect(await directConversationId(f.db, f.orgA, f.alice, "bob")).toBe(dm.id);
  expect(await directConversationId(f.db, f.orgA, f.alice, "carol")).toBeNull();
  expect(await directConversationId(f.db, f.orgA, root.authorActorEntityId, "alice")).toBeNull();
});

test.each(["top_level", "new_thread"] as const)(
  "cross-conversation %s promotes selected replies once",
  async (to) => {
    const { alice, channel, dm } = await moveFixture();
    const root = await alice.sendMessage(channel.id, "Question");
    const first = await alice.sendMessage(channel.id, "First", root.id);
    const second = await alice.sendMessage(channel.id, "Second", root.id);
    const messageIds = [first.id, second.id];
    const { db, queries } = recordQueries();
    await db.transaction((tx) =>
      moveMessages(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
        { userId: "alice", organizationId: f.orgA },
        { messageIds, to, conversationId: dm.id },
      ),
    );
    expect(await places(messageIds)).toEqual({
      [first.id]: null,
      [second.id]: to === "top_level" ? null : first.id,
    });
    expect(
      queries.filter((query) => /^update "messaging_messages" set "conversation_id"/i.test(query)),
    ).toHaveLength(to === "top_level" ? 1 : 2);
  },
);

test("an authorized background move runs directly and retries do not move it twice", async () => {
  const x = await moveFixture();
  const root = await x.alice.sendMessage(x.channel.id, "Root");
  const reply = await x.alice.sendMessage(x.channel.id, "Move this", root.id);
  const input = { requestId: crypto.randomUUID(), messageIds: [reply.id], to: "top_level" };
  const turn = dmTurn(x.dm.id, "unattended");
  const result = await x.call("move_messages", input, turn);
  expect(result).toMatchObject({ messageIds: [reply.id], threadId: null });
  expect(await x.call("move_messages", input, turn)).toEqual(result);
  expect(await places([reply.id])).toEqual({ [reply.id]: null });
});

test("approved moves take whole threads between an internal channel, DM and group without granting membership", async () => {
  const { alice, bob, agent, channel, move } = await moveFixture();
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const group = await alice.createConversation({
    kind: "group",
    emails: ["bob@example.com"],
    agentIds: [agent.agentId],
  });
  const root = await bob.sendMessage(channel.id, "Question");
  const reply = await alice.sendMessage(channel.id, "Answer", root.id);
  const before = await f.db
    .select()
    .from(messagingParticipants)
    .where(inArray(messagingParticipants.conversationId, [dm.id, group.id]));
  for (const destination of [dm, group, channel]) {
    expect(
      await move({ messageIds: [root.id], to: "top_level", conversationId: destination.id }),
    ).toMatchObject({ status: "executed" });
    expect(
      (await alice.listMessages(destination.id, root.id)).map((message) => message.id),
    ).toEqual([reply.id]);
  }
  expect(
    await f.db
      .select()
      .from(messagingParticipants)
      .where(inArray(messagingParticipants.conversationId, [dm.id, group.id])),
  ).toEqual(before);
});

test("a single reply moves across conversations without moving its root or replies to it", async () => {
  const { alice, channel, move } = await moveFixture();
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(channel.id, "Question");
  const reply = await alice.sendMessage(channel.id, "Move this", root.id);
  const later = await alice.sendMessage(
    channel.id,
    "Stays here",
    root.id,
    undefined,
    undefined,
    reply.id,
  );
  expect(
    await move({ messageIds: [reply.id], to: "top_level", conversationId: dm.id }),
  ).toMatchObject({ status: "executed", receipt: { conversationId: dm.id, threadId: null } });
  expect((await alice.listMessages(channel.id, root.id)).map((message) => message.id)).toEqual([
    later.id,
  ]);
  expect((await alice.listMessages(dm.id)).map((message) => message.id)).toEqual([reply.id]);
  const [remaining] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, later.id));
  expect(remaining?.replyToMessageId).toBeNull();
});

test("ordinary threads merge across internal conversations and retain all message identities", async () => {
  const { alice, channel, move } = await moveFixture();
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(channel.id, "Question");
  const reply = await alice.sendMessage(channel.id, "Answer", root.id);
  const target = await alice.sendMessage(dm.id, "Destination");
  expect(
    await move({ messageIds: [root.id], to: "thread", threadId: target.id, conversationId: dm.id }),
  ).toMatchObject({ status: "executed", receipt: { conversationId: dm.id, threadId: target.id } });
  expect((await alice.listMessages(dm.id, target.id)).map((message) => message.id)).toEqual([
    root.id,
    reply.id,
  ]);
  expect(await alice.listMessages(channel.id)).toEqual([]);
});

test("transfers refuse partner conversations in either direction, including individual replies", async () => {
  const { alice, channel, propose } = await moveFixture();
  const shared = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "partner", emails: ["outside@example.com"] });
  const root = await alice.sendMessage(channel.id, "Internal");
  const partner = await alice.sendMessage(shared.id, "Partner");
  const reply = await alice.sendMessage(shared.id, "Partner reply", partner.id);
  for (const input of [
    { messageIds: [root.id], to: "top_level", conversationId: shared.id },
    { messageIds: [partner.id], to: "top_level", conversationId: channel.id },
    { messageIds: [reply.id], to: "thread", threadId: root.id },
  ] satisfies Move[]) {
    expect(await rejection(propose(input))).toBeInstanceOf(ValidationError);
  }
  expect((await alice.listMessages(channel.id)).map((message) => message.id)).toEqual([root.id]);
  expect((await alice.listMessages(shared.id, partner.id)).map((message) => message.id)).toEqual([
    reply.id,
  ]);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("a move into an owner-agent DM keeps other authors out of its private history", async () => {
  const { alice, bob, channel, dm, move } = await moveFixture();
  const root = await bob.sendMessage(channel.id, "Authored by Bob");
  const reply = await alice.sendMessage(channel.id, "Owner's reply", root.id);
  expect(
    await move({ messageIds: [root.id], to: "top_level", conversationId: dm.id }),
  ).toMatchObject({ status: "executed" });
  expect(await rejection(bob.listMessages(dm.id, root.id))).toBeInstanceOf(AccessDeniedError);
  const authors = await f.db
    .select()
    .from(messagingParticipants)
    .where(eq(messagingParticipants.conversationId, dm.id));
  expect(authors.find((person) => person.actorEntityId === f.bob)?.leftAt).toBeInstanceOf(Date);
  expect((await alice.listMessages(dm.id, root.id)).map((message) => message.id)).toEqual([
    reply.id,
  ]);
});

test("new threads across conversations carry each selected root's replies, including deleted replies", async () => {
  const { alice, channel, dm, move } = await moveFixture();
  const first = await alice.sendMessage(channel.id, "First root");
  const firstReply = await alice.sendMessage(channel.id, "First answer", first.id);
  const second = await alice.sendMessage(channel.id, "Second root");
  const secondReply = await alice.sendMessage(channel.id, "Second answer", second.id);
  await alice.deleteMessage(secondReply.id);
  expect(
    await move({ messageIds: [second.id, first.id], to: "new_thread", conversationId: dm.id }),
  ).toMatchObject({ status: "executed", receipt: { threadId: first.id, conversationId: dm.id } });
  expect(await places([first.id, firstReply.id, second.id, secondReply.id])).toEqual({
    [first.id]: null,
    [firstReply.id]: first.id,
    [second.id]: first.id,
    [secondReply.id]: first.id,
  });
  expect(await alice.listMessages(channel.id)).toEqual([]);
  expect((await alice.listMessages(dm.id, first.id)).map((message) => message.id)).toEqual([
    firstReply.id,
    second.id,
    secondReply.id,
  ]);
});

test("moving an approval's anchor reply does not move its old thread or leave a mismatched request", async () => {
  const { alice, channel, dm, move, proposeCall } = await moveFixture();
  const root = await alice.sendMessage(channel.id, "Old thread");
  const reply = await alice.sendMessage(channel.id, "Reply with a pending decision", root.id);
  const requestId = await proposeCall(
    "move_messages",
    {
      requestId: crypto.randomUUID(),
      messageIds: [reply.id],
      to: "top_level",
    },
    threadTurn(channel.id, root.id),
  );
  await f.db
    .update(agentRequests)
    .set({ anchorMessageId: reply.id })
    .where(eq(agentRequests.id, requestId));
  const target = await alice.sendMessage(dm.id, "Destination");
  expect(await move({ messageIds: [reply.id], to: "thread", threadId: target.id })).toMatchObject({
    status: "executed",
  });
  const [request] = await f.db.select().from(agentRequests).where(eq(agentRequests.id, requestId));
  expect(request).toMatchObject({
    anchorMessageId: reply.id,
    conversationId: dm.id,
    threadId: target.id,
    status: "pending",
  });
  expect(await places([root.id])).toEqual({ [root.id]: null });
  expect(await alice.listMessages(channel.id, root.id)).toEqual([]);
});

test("a cross-conversation reply move expires competing proposals instead of moving it twice", async () => {
  const { alice, channel, dm, propose, approve } = await moveFixture();
  const root = await alice.sendMessage(channel.id, "Question");
  const reply = await alice.sendMessage(channel.id, "Answer", root.id);
  const target = await alice.sendMessage(dm.id, "Destination");
  const first = await propose({ messageIds: [reply.id], to: "thread", threadId: target.id });
  const second = await propose({ messageIds: [reply.id], to: "top_level", conversationId: dm.id });
  expect(await approve(second)).toMatchObject({ status: "executed" });
  expect(await approve(first)).toEqual({ status: "failed", error: staleProposalError });
  expect((await alice.listMessages(dm.id)).map((message) => message.id)).toEqual([
    reply.id,
    target.id,
  ]);
});

test("a dormant partner connection does not make its shared channel an internal destination", async () => {
  const { alice, channel, propose } = await moveFixture();
  const shared = await alice.createConversation({ kind: "channel", name: "shared-with-no-posts" });
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await createSharingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).shareWithOrganization(shared.id, f.orgB);
  await f.db.update(organizationConnections).set({ disconnectedAt: new Date() });
  const root = await alice.sendMessage(channel.id, "Internal");
  const partnerRoot = await alice.sendMessage(shared.id, "Partner channel");
  for (const [messageId, destination] of [
    [root.id, shared.id],
    [partnerRoot.id, channel.id],
  ]) {
    const error = await rejection(
      propose({ messageIds: [messageId!], to: "top_level", conversationId: destination }),
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("shared");
  }
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("merging thread state preserves the destination's unfollow choice and removes inaccessible followers", async () => {
  const { alice, channel, dm, move } = await moveFixture();
  const source = await alice.sendMessage(channel.id, "Source");
  const reply = await alice.sendMessage(channel.id, "Source reply", source.id);
  const target = await alice.sendMessage(dm.id, "Destination");
  await f.db.insert(messagingThreadFollowers).values([
    {
      conversationId: channel.id,
      threadId: source.id,
      organizationId: f.orgA,
      actorEntityId: f.alice,
      following: true,
    },
    {
      conversationId: channel.id,
      threadId: source.id,
      organizationId: f.orgA,
      actorEntityId: f.bob,
      following: true,
    },
    {
      conversationId: dm.id,
      threadId: target.id,
      organizationId: f.orgA,
      actorEntityId: f.alice,
      following: false,
    },
  ]);
  await f.db.insert(messagingThreadReadPositions).values({
    conversationId: channel.id,
    threadId: source.id,
    organizationId: f.orgA,
    actorEntityId: f.alice,
    messageId: reply.id,
    messageCreatedAt: reply.createdAt,
  });
  expect(await move({ messageIds: [source.id], to: "thread", threadId: target.id })).toMatchObject({
    status: "executed",
  });
  expect(await f.db.select().from(messagingThreadFollowers)).toEqual([
    {
      conversationId: dm.id,
      threadId: target.id,
      organizationId: f.orgA,
      actorEntityId: f.alice,
      following: false,
    },
  ]);
  expect(await f.db.select().from(messagingThreadReadPositions)).toEqual([]);
});

test("a reply committed after move planning rejects the stale merge without splitting the thread", async () => {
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
  expect(error).toBeInstanceOf(ConflictError);
  expect(error.message).toBe("These messages changed. Read them again and retry.");
  const reply = await replying;
  expect(await places([root.id, reply.id, destination.id])).toEqual({
    [root.id]: null,
    [reply.id]: root.id,
    [destination.id]: null,
  });
});

test("deleting the destination while a move is planned rejects the move without hiding the source", async () => {
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "deleted-target" });
  const source = await alice.sendMessage(channel.id, "Must not be lost");
  const target = await alice.sendMessage(channel.id, "Deleted destination");
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const deleting = f.db.transaction(async (tx) => {
    await createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).deleteMessage(
      target.id,
    );
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  let moving: Promise<Error> | undefined;
  try {
    const holder = await held.promise;
    moving = rejection(
      f.db.transaction((tx) =>
        moveMessages(
          new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
          { userId: "alice", organizationId: f.orgA },
          { messageIds: [source.id], to: "thread", threadId: target.id },
        ),
      ),
    );
    await untilBlockedBy(holder, moving);
  } finally {
    release.resolve();
    await deleting;
  }
  expect(await moving).toBeInstanceOf(ConflictError);
  expect(
    (await alice.listMessages(channel.id)).find((message) => message.id === source.id),
  ).toMatchObject({ body: "Must not be lost", deletedAt: null, threadId: null });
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
    { messageIds: [loose.id], to: "thread", threadId: foreign.id, conversationId: channel.id },
    "destination thread's conversation",
  );
  await refused({ messageIds: [loose.id, reply.id], to: "top_level" }, "same place");
  expect(
    await rejection(propose({ messageIds: [deleted.id, loose.id], to: "new_thread" })),
  ).toBeInstanceOf(AccessDeniedError);
  await refused({ messageIds: [loose.id], to: "thread" }, "Set threadId");
  await refused(
    { messageIds: [reply.id], to: "thread", threadId: root.id },
    "already in that thread",
  );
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

test("splitting replies into a new thread and merging them back preserves both read boundaries", async () => {
  const { alice, bob, move } = await moveFixture();
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await bob.sendMessage(dm.id, "Original thread");
  const seen = await alice.sendMessage(dm.id, "Seen", root.id);
  const pending = await alice.sendMessage(dm.id, "Unread", root.id);
  const stays = await alice.sendMessage(
    dm.id,
    "Leave here",
    root.id,
    undefined,
    undefined,
    pending.id,
  );
  await bob.markRead(dm.id, seen.id);
  await move({ messageIds: [pending.id, seen.id], to: "new_thread" });
  expect(await bob.unreadCounts()).toMatchObject([
    { firstUnreadMessageId: null, unreadReplyThreadIds: [seen.id, root.id] },
  ]);
  await bob.markRead(dm.id, pending.id);
  await move({ messageIds: [seen.id], to: "thread", threadId: root.id });
  expect(await places([seen.id, pending.id])).toEqual({
    [seen.id]: root.id,
    [pending.id]: root.id,
  });
  expect(await bob.unreadMessageIds()).toEqual([stays.id]);
  await move({ messageIds: [pending.id, stays.id], to: "top_level" });
  expect(await bob.unreadCounts()).toMatchObject([
    { firstUnreadMessageId: stays.id, unreadCount: 1, unreadReplyThreadIds: [] },
  ]);
});

test("an approved channel move preserves reads made while approval was pending", async () => {
  const { alice, bob, channel, propose, approve } = await moveFixture();
  const destination = await alice.createConversation({ kind: "channel", name: "pricing" });
  await bob.joinConversation(channel.id);
  await bob.joinConversation(destination.id);
  const root = await alice.sendMessage(channel.id, "Pricing");
  const proposal = await propose({
    messageIds: [root.id],
    to: "channel",
    conversationId: destination.id,
  });
  expect(await bob.unreadMessageIds()).toEqual([root.id]);
  await bob.markRead(channel.id, root.id);

  expect(await approve(proposal)).toMatchObject({ status: "executed" });
  expect(await bob.unreadMessageIds()).toEqual([]);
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
  const { agent, alice, channel, move, turn, proposeCall } = await moveFixture();
  const destination = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(channel.id, "Agent, look at this");
  const reply = await alice.sendMessage(channel.id, "More detail", root.id);
  const inThread = threadTurn(channel.id, root.id);
  const { turnId } = await turn(inThread);
  const requestId = await proposeCall(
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
