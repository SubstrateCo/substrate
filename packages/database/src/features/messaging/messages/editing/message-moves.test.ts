import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { staleProposalError } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../../errors";
import { agentRequests } from "../../../../schema";
import { ownerAgentWork } from "../../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../../testing/agent-work/mcp";
import { dmTurn, threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import { rejection } from "../../../../testing/rejection";
import { messagePlaces } from "./message-moves";
import { expect, test } from "bun:test";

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

  // From a thread into a new thread: the earliest reply becomes a top-level root.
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
