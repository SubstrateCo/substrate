import { staleProposalError, targetDeletedInstruction } from "@substrate/contracts/agent-work";
import { coreAppIds } from "@substrate/contracts/apps";
import type { ApprovalPendingResult } from "@substrate/contracts/external-assistants";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import {
  entities,
  externalInboxItems,
  externalRequests,
  idempotentRequests,
} from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { queryNeedsYou } from "../../agent-work/status/needs-you";
import { externalToolCatalog } from "../execution/catalog";
import { createExternalAssistantRepository } from "../identity/repository";
import { asAssistant, externalAssistant, joinConversation } from "../inbox/test-support";
import { callAs } from "../subscriptions/test-support";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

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

/** Alice's assistant, her task, and the call that deletes it. */
async function deletion() {
  const assistant = await externalAssistant(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Old" });
  const input = { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.entityId] };
  const propose = (value = input) =>
    callAs<ApprovalPendingResult>(f, assistant, "delete_records", value);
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
  return { assistant, alice, project, task, input, propose, taskExists, results };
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
  const rows = await f.db.select().from(externalRequests);
  expect(rows).toEqual([
    expect.objectContaining({
      id: pending.requestId,
      assistantId: x.assistant.id,
      ownerUserId: "alice",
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

test("access is checked before the call waits: a record the owner cannot open is refused", async () => {
  const x = await deletion();
  const bob = f.forActor(f.bob);
  const hidden = await bob.projects.create({ name: "Bob's" });
  const task = await bob.tasks.create({ projectEntityId: hidden.entityId, title: "Private" });
  const refused = await rejection(
    x.propose({ ...x.input, requestId: crypto.randomUUID(), recordIds: [task.entityId] }),
  );
  expect(refused).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(externalRequests)).toEqual([]);
});

test("approval runs the call once and delivers its result; the first of approve and decline wins", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const [first, second] = await Promise.all([
    ownerAgentWork(f.db, owner()),
    ownerAgentWork(f.db, owner()),
  ]);
  const decided = await Promise.allSettled([
    first.approveAssistantProposal(requestId),
    second.declineAssistantProposal(requestId),
  ]);
  const won = decided.filter((result) => result.status === "fulfilled");
  const lost = decided.filter((result) => result.status === "rejected");
  expect(won).toHaveLength(1);
  expect(lost.map((result) => result.reason)).toEqual([expect.any(ConflictError)]);
  const approved = decided[0]!.status === "fulfilled";
  expect(await x.taskExists()).toBe(!approved);
  const [row] = await f.db.select().from(externalRequests);
  expect(row!.status).toBe(approved ? "executed" : "resolved");
  expect(await x.results()).toEqual([
    expect.objectContaining({
      dedupeKey: `request:${requestId}`,
      sourceRef: { requestId },
      state: "unhandled",
    }),
  ]);
  // A second decision changes nothing.
  expect(await rejection(first.approveAssistantProposal(requestId))).toBeInstanceOf(ConflictError);
  expect(await x.results()).toHaveLength(1);
});

test("the result item tells the assistant what ran", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const work = await ownerAgentWork(f.db, owner());
  const { outcome } = (await work.approveAssistantProposal(requestId)).result;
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

test("a target that changed since the proposal fails as for agents, and nothing runs", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  await x.alice.tasks.update(x.task.entityId, { title: "Changed" });
  const work = await ownerAgentWork(f.db, owner());
  const { status, outcome } = (await work.approveAssistantProposal(requestId)).result;
  expect(status).toBe("failed");
  expect(outcome).toEqual({ status: "failed", error: staleProposalError });
  expect(await x.taskExists()).toBe(true);
});

test("declining runs nothing and tells the assistant", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const work = await ownerAgentWork(f.db, owner());
  expect((await work.declineAssistantProposal(requestId)).result).toEqual({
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
  expect((await work.declineAssistantProposal(requestId)).result.outcome).toEqual({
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
  for (const decide of [
    () => bob.approveAssistantProposal(requestId),
    () => bob.declineAssistantProposal(requestId),
  ])
    expect(await rejection(decide())).toBeInstanceOf(AccessDeniedError);
  expect((await bob.listNeedsYou()).assistantRequests).toEqual([]);
  expect(await x.taskExists()).toBe(true);
});

test("turning the assistant off cancels its requests, and an expired request takes no decision", async () => {
  const x = await deletion();
  const { requestId } = await x.propose();
  const late = await x.propose({ ...x.input, requestId: crypto.randomUUID() });
  await f.db
    .update(externalRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(externalRequests.id, late.requestId));
  const work = await ownerAgentWork(f.db, owner());
  expect(await rejection(work.approveAssistantProposal(late.requestId))).toBeInstanceOf(
    ConflictError,
  );
  expect(((await work.listNeedsYou()).assistantRequests ?? []).map((view) => view.id)).toEqual([
    requestId,
  ]);

  await createExternalAssistantRepository(f.db, "alice", f.orgA).update({
    id: x.assistant.id,
    enabled: false,
  });
  const [row] = await f.db
    .select({ status: externalRequests.status })
    .from(externalRequests)
    .where(eq(externalRequests.id, requestId));
  expect(row!.status).toBe("cancelled");
  expect(await rejection(work.approveAssistantProposal(requestId))).toBeInstanceOf(ConflictError);
  expect(await x.taskExists()).toBe(true);
});

test("a question round trip: asked under the reply, listed for the owner, answered into the inbox", async () => {
  const assistant = await externalAssistant(f);
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "plan" });
  await joinConversation(f, channel.id, assistant);
  const root = await f
    .messaging("alice")
    .sendMessage(channel.id, `@[agent:${assistant.actorId}] plan the launch`);
  const asked = await callAs<ExternalToolOutput<"reply">>(f, assistant, "reply", {
    requestId: crypto.randomUUID(),
    // Asking needs the owner's item, as it needs an interactive turn for an agent.
    itemId: await ownerItemOf(assistant.id),
    to: { conversationId: channel.id, threadId: root.id },
    body: "Which week?",
    ask: { question: "Which week?", options: [{ label: "Next" }, { label: "Later" }] },
  });
  expect(asked.questionId).toEqual(expect.any(String));
  const work = await ownerAgentWork(f.db, owner());
  const [view] = (await work.listNeedsYou()).assistantRequests ?? [];
  expect(view).toMatchObject({
    source: "assistant",
    id: asked.questionId,
    kind: "question",
    agent: { actorId: assistant.actorId, name: "Muse", provider: "muse" },
    place: {
      access: "visible",
      conversationId: channel.id,
      threadId: root.id,
      anchorMessageId: asked.messageId,
    },
    payload: { type: "questions" },
  });
  expect(await work.listConversationAssistantRequests(channel.id)).toEqual([view!]);

  await work.respondToAssistantRequest(asked.questionId!, {
    type: "questions",
    answers: { answer: ["Next"] },
  });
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
  expect((await work.listNeedsYou()).assistantRequests ?? []).toEqual([]);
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
  const [view] = (await work.listNeedsYou()).assistantRequests ?? [];
  expect(view).toEqual({
    source: "assistant",
    id: asked.questionId!,
    assistantId: assistant.id,
    agent: expect.objectContaining({ name: "Muse" }),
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

test("Needs you reads assistant requests only for an owner who has an assistant", async () => {
  const measure = async (externalAssistants: boolean) => {
    const recorded = recordQueries();
    const measured = await measureDatabaseWork(() =>
      queryNeedsYou(recorded.db, owner(), { externalAssistants }),
    );
    return {
      statements: measured.statements,
      reads: recorded.queries.filter((query) => query.includes('from "external_requests"')).length,
    };
  };
  await f.verifyEmails();
  const without = await measure(false);
  expect(without.reads).toBe(0);
  const x = await deletion();
  await x.propose();
  const work = await ownerAgentWork(f.db, owner());
  expect((await work.listNeedsYou()).assistantRequests ?? []).toHaveLength(1);
  const withAssistant = await measure(true);
  expect(withAssistant).toEqual({ statements: without.statements + 1, reads: 1 });
});

test("search and execute offer the calls that wait for the owner, worded for an assistant", () => {
  const deletion = externalToolCatalog([...coreAppIds]).server.get("delete_records")!;
  expect(deletion.description).toContain("returns status approval_pending");
  expect(deletion.description).not.toContain("APPROVAL_PENDING");
  const move = externalToolCatalog([...coreAppIds]).server.get("move_messages")!;
  expect(move.description).toContain("returns status approval_pending");
});
