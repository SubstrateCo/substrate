import { staleProposalError, targetDeletedInstruction } from "@substrate/contracts/agent-work";
import { coreAppIds } from "@substrate/contracts/apps";
import type { ApprovalPendingResult } from "@substrate/contracts/external-assistants";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import {
  agentRequests,
  agentTurns,
  agentWorkItems,
  entities,
  externalInboxItems,
  idempotentRequests,
  userAgents,
} from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { externalToolCatalog } from "../execution/catalog";
import { executeExternalTool, type ExternalToolArguments } from "../execution/execution";
import { assistantSettings } from "../identity/test-support";
import {
  asAssistant,
  assistantDm,
  externalAssistant,
  joinConversation,
} from "../inbox/test-support";
import { callAs } from "../subscriptions/test-support";
import { expect, test } from "bun:test";
import { and, eq, inArray, sql } from "drizzle-orm";

const f = setupDatabase();
const owner = () => ({ userId: "alice", organizationId: f.orgA });

/** The assistant's one item: its owner's mention. */
async function ownerItemOf(assistantId: string) {
  const [item] = await f.db
    .select({ id: externalInboxItems.id })
    .from(externalInboxItems)
    .where(eq(externalInboxItems.assistantId, assistantId));
  return item!.id;
}

/** Alice's assistant with her direct message, her task, and the call that deletes it. */
async function deletion() {
  const assistant = await externalAssistant(f);
  await f.messaging("alice").sendMessage((await assistantDm(f, assistant)).id, "Clean up");
  const itemId = await ownerItemOf(assistant.id);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Old" });
  const input = { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.entityId] };
  // The proposal's origin is the item it works on, as an agent's is its turn.
  const propose = async (value: ExternalToolArguments = input, item: string | undefined = itemId) =>
    // SAFETY: delete_records waits for the owner, so the call returns the pending result.
    (
      await executeExternalTool(
        f.db,
        assistant.identity,
        { name: "delete_records", input: value, itemId: item },
        { serverUrl: "https://api.example.test" },
      )
    ).result as ApprovalPendingResult;
  // A deletion marks the record's entity deleted.
  const taskExists = async () => {
    const [row] = await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.entityId, task.entityId));
    return !!row && row.deletedAt === null;
  };
  const results = () =>
    f.db
      .select()
      .from(externalInboxItems)
      .where(
        and(
          eq(externalInboxItems.assistantId, assistant.id),
          eq(externalInboxItems.reason, "approval_result"),
        ),
      );
  return { assistant, itemId, alice, project, task, input, propose, taskExists, results };
}

test("a call that needs approval is stored with its hash and basis, and a retry returns the same pending result", async () => {
  const x = await deletion();
  const pending = await x.propose();
  expect(pending).toEqual({
    status: "approval_pending",
    requestId: expect.any(String),
    message: expect.stringContaining("Your owner must approve this"),
  });
  expect(await x.propose()).toEqual(pending);
  const rows = await f.db.select().from(agentRequests);
  expect(rows).toEqual([
    expect.objectContaining({
      id: pending.requestId,
      userAgentId: x.assistant.id,
      agentActorEntityId: x.assistant.actorId,
      ownerUserId: "alice",
      // An agent request whose origin is the inbox item, not a turn.
      sourceItemId: x.itemId,
      turnId: null,
      sessionKey: null,
      mode: "async",
      kind: "proposal",
      status: "pending",
      payload: { type: "proposal", summary: "Delete 1 task" },
      proposedAction: {
        tool: "delete_records",
        input: { recordType: "task", recordIds: [x.task.entityId] },
      },
      actionHash: expect.any(String),
      targetBasis: { entities: { [x.task.entityId]: expect.any(String) }, conversations: {} },
    }),
  ]);
  expect(await x.taskExists()).toBe(true);
  // The ledger keeps the pending receipt, so the retry made no second request.
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(1);
});

test("a call without an item, as from scheduled work, waits with no place; approve runs it once, decline runs nothing, and each result arrives", async () => {
  // Work the assistant's own platform scheduled has no inbox item, as an agent's background turn
  // has no owner message.
  const x = await deletion();
  const { requestId } = await x.propose(x.input, "");
  const request = async (id: string) =>
    (await f.db.select().from(agentRequests).where(eq(agentRequests.id, id)))[0]!;
  expect(await request(requestId)).toMatchObject({
    sourceItemId: null,
    turnId: null,
    sessionKey: null,
    conversationId: null,
    status: "pending",
  });
  const work = await ownerAgentWork(f.db, owner());
  expect((await work.listNeedsYou()).requests.find((view) => view.id === requestId)).toMatchObject({
    place: { access: "none" },
    proposal: { action: { tool: "delete_records" } },
  });

  expect((await work.approveProposal(requestId)).result.status).toBe("executed");
  expect(await x.taskExists()).toBe(false);
  expect(await rejection(work.approveProposal(requestId))).toBeInstanceOf(ConflictError);

  const kept = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Keep" });
  const declined = await x.propose(
    { requestId: crypto.randomUUID(), recordType: "task", recordIds: [kept.entityId] },
    "",
  );
  await work.declineProposal(declined.requestId);
  expect((await request(declined.requestId)).status).toBe("resolved");
  const [keptRow] = await f.db
    .select({ deletedAt: entities.deletedAt })
    .from(entities)
    .where(eq(entities.entityId, kept.entityId));
  expect(keptRow!.deletedAt).toBeNull();

  // Without a thread, each result item names only its request.
  expect((await x.results()).map((item) => item.sourceRef)).toEqual([
    { requestId },
    { requestId: declined.requestId },
  ]);
  expect(
    await f.db.select().from(agentWorkItems).where(eq(agentWorkItems.userAgentId, x.assistant.id)),
  ).toEqual([]);
  expect(
    await f.db.select().from(agentTurns).where(eq(agentTurns.userAgentId, x.assistant.id)),
  ).toEqual([]);
});

test("access is checked before the call waits: a record the owner cannot open is refused", async () => {
  const x = await deletion();
  const bob = f.forActor(f.bob);
  const hidden = await bob.projects.create({ name: "Bob's" });
  const task = await bob.tasks.create({ projectEntityId: hidden.entityId, title: "Private" });
  const refused = await rejection(
    x.propose({ ...x.input, requestId: crypto.randomUUID(), recordIds: [task.entityId] }),
  );
  expect(refused).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("approval runs the call once and delivers its result; the first of approve and decline wins", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const [first, second] = await Promise.all([
    ownerAgentWork(f.db, owner()),
    ownerAgentWork(f.db, owner()),
  ]);
  const decided = await Promise.allSettled([
    first.approveProposal(requestId),
    second.declineProposal(requestId),
  ]);
  const won = decided.filter((result) => result.status === "fulfilled");
  const lost = decided.filter((result) => result.status === "rejected");
  expect(won).toHaveLength(1);
  expect(lost.map((result) => result.reason)).toEqual([expect.any(ConflictError)]);
  const approved = decided[0]!.status === "fulfilled";
  expect(await x.taskExists()).toBe(!approved);
  const [row] = await f.db.select().from(agentRequests);
  expect(row!.status).toBe(approved ? "executed" : "resolved");
  expect(await x.results()).toEqual([
    expect.objectContaining({
      dedupeKey: `request:${requestId}`,
      // The result arrives in the thread of the item the call came from.
      sourceRef: expect.objectContaining({ requestId, conversationId: expect.any(String) }),
      state: "unhandled",
    }),
  ]);
  // A second decision changes nothing.
  expect(await rejection(first.approveProposal(requestId))).toBeInstanceOf(ConflictError);
  expect(await x.results()).toHaveLength(1);
});

test("the result item tells the assistant what ran", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const work = await ownerAgentWork(f.db, owner());
  const { outcome } = (await work.approveProposal(requestId)).result;
  expect(outcome).toMatchObject({ status: "executed" });
  expect(await x.taskExists()).toBe(false);
  const [item] = await x.results();
  const context = await asAssistant(f, x.assistant).getItemContext(item!.id);
  expect(context.request).toEqual({
    id: requestId,
    kind: "proposal",
    status: "executed",
    summary: "Delete 1 task",
    tool: "delete_records",
    decision: "approved",
    outcome: expect.objectContaining({ status: "executed" }),
    answer: null,
  });
  expect(context.instructions).toContain("it ran once");
  // Another assistant of the owner cannot open the item or its request.
  const other = await externalAssistant(f, "alice", "Dots");
  expect(await rejection(asAssistant(f, other).getItemContext(item!.id))).toBeInstanceOf(
    ValidationError,
  );
});

test("turning Tasks off before approval preserves the task", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, x.assistant.id));
  expect(await rejection(x.propose())).toBeInstanceOf(AppDisabledError);
  const work = await ownerAgentWork(f.db, owner());
  const decision = await work.approveProposal(requestId);
  expect(await x.taskExists()).toBe(true);
  expect(decision.result.status).toBe("failed");
});

test("a target that changed since the proposal fails as for agents, and nothing runs", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  await x.alice.tasks.update(x.task.entityId, { title: "Changed" });
  const work = await ownerAgentWork(f.db, owner());
  const { status, outcome } = (await work.approveProposal(requestId)).result;
  expect(status).toBe("failed");
  expect(outcome).toEqual({ status: "failed", error: staleProposalError });
  expect(await x.taskExists()).toBe(true);
});

test("declining runs nothing and tells the assistant", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const work = await ownerAgentWork(f.db, owner());
  expect((await work.declineProposal(requestId)).result).toEqual({
    status: "resolved",
    outcome: { status: "declined" },
  });
  expect(await x.taskExists()).toBe(true);
  const [item] = await x.results();
  const context = await asAssistant(f, x.assistant).getItemContext(item!.id);
  expect(context.request).toMatchObject({ decision: "declined", outcome: { status: "declined" } });
  expect(context.instructions).toContain("Do not run it again");
});

test("dismissing a proposal whose record was deleted tells the assistant why", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  await x.alice.tasks.delete(x.task.entityId, x.project.entityId);
  const work = await ownerAgentWork(f.db, owner());
  expect((await work.declineProposal(requestId)).result.outcome).toEqual({
    status: "declined",
    reason: "target_deleted",
  });
  const [item] = await x.results();
  const context = await asAssistant(f, x.assistant).getItemContext(item!.id);
  expect(context.request).toMatchObject({
    decision: "declined",
    outcome: { status: "declined", reason: "target_deleted" },
  });
  expect(context.instructions).toContain(targetDeletedInstruction);
});
test("only the owner decides", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  for (const decide of [() => bob.approveProposal(requestId), () => bob.declineProposal(requestId)])
    expect(await rejection(decide())).toBeInstanceOf(AccessDeniedError);
  expect((await bob.listNeedsYou()).requests).toEqual([]);
  expect(await x.taskExists()).toBe(true);
});

test("a turned-off assistant keeps its request, as an agent does; its result waits in the inbox, and an expired request takes no decision", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const late = await x.propose({ ...x.input, requestId: crypto.randomUUID() });
  await f.db
    .update(agentRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentRequests.id, late.requestId));
  const work = await ownerAgentWork(f.db, owner());
  expect(await rejection(work.approveProposal(late.requestId))).toBeInstanceOf(ConflictError);
  expect((await work.listNeedsYou()).requests.map((view) => view.id)).toEqual([requestId]);

  await assistantSettings(f.db, "alice", f.orgA).update({
    id: x.assistant.id,
    enabled: false,
  });
  expect((await work.listNeedsYou()).requests.map((view) => view.id)).toEqual([requestId]);
  // The owner still decides it. As for a turned-off agent, an approval runs nothing while the
  // assistant is off: it fails. Its result waits in the inbox until the owner turns the assistant
  // on, as a responsible change made while it is off does.
  expect((await work.approveProposal(requestId)).result).toMatchObject({
    status: "failed",
    outcome: { status: "failed" },
  });
  expect(await x.taskExists()).toBe(true);
  expect(await x.results()).toEqual([
    expect.objectContaining({
      reason: "approval_result",
      sourceRef: expect.objectContaining({ requestId }),
      state: "unhandled",
    }),
  ]);
});

test("removing the assistant cancels its pending question and proposal, as removing an agent does", async () => {
  const x = await deletion();
  // Outside its direct conversation, which its removal deletes with what sits in it.
  const { requestId } = await x.propose(x.input, "");
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "plan" });
  await joinConversation(f, channel.id, x.assistant);
  const root = await f
    .messaging("alice")
    .sendMessage(channel.id, `@[agent:${x.assistant.actorId}] plan the launch`);
  const items = await f.db
    .select({ id: externalInboxItems.id })
    .from(externalInboxItems)
    .where(eq(externalInboxItems.reason, "mention"));
  const asked = await callAs<ExternalToolOutput<"reply">>(f, x.assistant, "reply", {
    requestId: crypto.randomUUID(),
    itemId: items[0]!.id,
    to: { conversationId: channel.id, threadId: root.id },
    body: "Which week?",
    ask: { question: "Which week?" },
  });
  const ids = [requestId, asked.questionId!];
  const work = await ownerAgentWork(f.db, owner());
  const listed = async () =>
    (await work.listNeedsYou()).requests.filter((view) => ids.includes(view.id));
  expect(await listed()).toHaveLength(2);

  await assistantSettings(f.db, "alice", f.orgA).remove(x.assistant.id);
  const rows = await f.db
    .select({ status: agentRequests.status })
    .from(agentRequests)
    .where(inArray(agentRequests.id, ids));
  expect(rows.map((row) => row.status)).toEqual(["cancelled", "cancelled"]);
  expect(await listed()).toEqual([]);
  // A cancelled request sends no result.
  expect(await x.results()).toEqual([]);
});

test("a question without an item is anchored to the reply and only the owner can answer it", async () => {
  const assistant = await externalAssistant(f);
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "plan", emails: ["bob@example.com"] });
  await joinConversation(f, channel.id, assistant);
  const root = await f.messaging("bob").sendMessage(channel.id, "Launch planning");
  const asked = await callAs<ExternalToolOutput<"reply">>(f, assistant, "reply", {
    requestId: crypto.randomUUID(),
    to: { conversationId: channel.id, threadId: root.id },
    body: "Which week?",
    ask: { question: "Which week?", options: [{ label: "Next" }, { label: "Later" }] },
  });
  expect(asked.questionId).toEqual(expect.any(String));
  expect(asked.handledItemId).toBeNull();
  const work = await ownerAgentWork(f.db, owner());
  const [view] = (await work.listNeedsYou()).requests;
  expect(view).toMatchObject({
    id: asked.questionId,
    userAgentId: assistant.id,
    turnId: null,
    sessionKey: null,
    kind: "question",
    agent: {
      actorId: assistant.actorId,
      name: "Muse",
      avatar: expect.any(String),
      provider: "muse",
    },
    place: {
      access: "visible",
      conversationId: channel.id,
      threadId: root.id,
      anchorMessageId: asked.messageId,
    },
    payload: { type: "questions" },
  });
  expect(await work.listConversationRequests(channel.id)).toEqual([view!]);

  const answer = { type: "questions" as const, answers: { answer: ["Next"] } };
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await rejection(bob.respondToRequest(asked.questionId!, answer))).toBeInstanceOf(
    AccessDeniedError,
  );
  await work.respondToRequest(asked.questionId!, answer);
  const [item] = await f.db
    .select()
    .from(externalInboxItems)
    .where(eq(externalInboxItems.reason, "answer"));
  expect(item!.sourceRef).toEqual({
    requestId: asked.questionId!,
    conversationId: channel.id,
    threadId: root.id,
    messageId: asked.messageId,
  });
  const context = await asAssistant(f, assistant).getItemContext(item!.id);
  expect(context.request).toMatchObject({ kind: "question", decision: "answered", answer: "Next" });
  expect(context.place).toEqual({ conversationId: channel.id, threadId: root.id });
  expect((await work.listNeedsYou()).requests).toEqual([]);
});

test("a request in a conversation the owner left shows no place or text", async () => {
  const assistant = await externalAssistant(f);
  const channel = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "secret",
    private: true,
    emails: ["alice@example.com"],
  });
  await joinConversation(f, channel.id, assistant);
  const root = await f.messaging("bob").sendMessage(channel.id, "Status");
  await f
    .messaging("alice")
    .sendMessage(channel.id, `@[agent:${assistant.actorId}] answer Bob`, root.id);
  const asked = await callAs<ExternalToolOutput<"reply">>(f, assistant, "reply", {
    requestId: crypto.randomUUID(),
    itemId: await ownerItemOf(assistant.id),
    to: { conversationId: channel.id, threadId: root.id },
    body: "Shall I?",
    ask: { question: "Shall I?" },
  });
  await f.messaging("alice").leaveConversation(channel.id);
  const work = await ownerAgentWork(f.db, owner());
  const [view] = (await work.listNeedsYou()).requests;
  expect(view).toEqual({
    id: asked.questionId!,
    userAgentId: assistant.id,
    turnId: null,
    agent: {
      actorId: assistant.actorId,
      name: "Muse",
      avatar: expect.any(String),
      provider: "muse",
    },
    kind: "question",
    mode: "async",
    status: "pending",
    createdAt: expect.any(String),
    resolvedAt: null,
    expiresAt: expect.any(String),
    place: { access: "hidden" },
  });
  expect(JSON.stringify(view)).not.toContain("secret");
});

test("search and execute offer the calls that wait for the owner, worded for an assistant", () => {
  const deletion = externalToolCatalog([...coreAppIds]).server.get("delete_records")!;
  expect(deletion.description).toContain("returns status approval_pending");
  expect(deletion.description).not.toContain("APPROVAL_PENDING");
  const move = externalToolCatalog([...coreAppIds]).server.get("move_messages")!;
  expect(move.description).not.toContain("approval_pending");
});
