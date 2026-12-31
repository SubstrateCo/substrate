import { registerDevice } from "../../../core/devices/repository";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { agentRequests, messagingMessages, userAgents } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { dmTurn, routineTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";

const f = setupDatabase();

const messagesIn = (conversationId: string) =>
  f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.conversationId, conversationId))
    .orderBy(messagingMessages.createdAt, messagingMessages.id);

const message = async (id: string) =>
  (await f.db.select().from(messagingMessages).where(eq(messagingMessages.id, id)))[0]!;

test("reply posts in DM and channel threads, with its turn", async () => {
  const { agent, alice, dm, call, turn: contextOf } = await mcpFixture(f);
  const question = await alice.sendMessage(dm.id, "Please help");
  const turn = threadTurn(dm.id, question.id);
  const sent = await call("reply", { requestId: crypto.randomUUID(), body: "Done" }, turn);
  const { turnId } = await contextOf(turn);
  expect(await message(sent.messageId)).toMatchObject({
    conversationId: dm.id,
    threadId: question.id,
    originTurnId: turnId,
    authorActorEntityId: agent.actorId,
  });

  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const root = await alice.sendMessage(channel.id, "Launch plan");
  const inThread = await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Draft" },
    threadTurn(channel.id, root.id),
  );
  expect(inThread).toMatchObject({
    conversationId: channel.id,
    threadId: root.id,
    questionId: null,
  });
});

test("an agent reply can link an exact standalone message in the owner's human DM", async () => {
  const { alice, dm, call } = await mcpFixture(f);
  const humanDm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const target = await alice.sendMessage(humanDm.id, "Pipeline review is Thursday");
  const question = await alice.sendMessage(dm.id, "Find that message and link it");
  const body = `Found it: @[message:${target.id}]`;
  const sent = await call(
    "reply",
    { requestId: crypto.randomUUID(), body },
    threadTurn(dm.id, question.id),
  );
  expect(await message(sent.messageId)).toMatchObject({ body, conversationId: dm.id });
  expect((await f.context().messagePage([sent.messageId]))[0]?.messaging).toMatchObject([
    {
      kind: "message",
      id: target.id,
      conversationId: humanDm.id,
      title: "Pipeline review is Thursday",
    },
  ]);
});

test("a reply hints the owner's agent work as caused by the home host", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const { hints } = await executeAgentTool(
    f.db,
    caller,
    "reply",
    { requestId: crypto.randomUUID(), body: "Done" },
    await x.turn(threadTurn(x.dm.id, root.id)),
  );
  const agentWork = hints.filter((hint) => hint.domain === "agent-work");
  // Baseline: no scope, so the home host reconciled after each of its own replies.
  expect(agentWork).toEqual([
    {
      audience: ["user", "alice"],
      domain: "agent-work",
      scope: "host",
      workOrganizationId: f.orgA,
    },
  ]);
});

test("a reply without attachments reads no attachments", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const context = await x.turn(threadTurn(x.dm.id, root.id));
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    executeAgentTool(
      recorded.db,
      caller,
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Done",
      },
      context,
    ),
  );
  const { result } = measured.result;
  expect("output" in result && result.output).toMatchObject({ attachments: [] });
  expect(recorded.queries.filter((query) => query.includes('from "message_attachments"'))).toEqual(
    [],
  );
  // Baseline: 15, with a read of the new message's attachments; 14 with a read of the message by
  // its request ID, which the claimed ledger row makes unnecessary.
  expect(
    recorded.queries.filter((query) => /from "messaging_messages" where .*request_id/i.test(query)),
  ).toEqual([]);
  // One additional statement reserves the interactive tool budget.
  expect(measured.statements).toBeLessThanOrEqual(14);
});

test("a background reply can use an accessible requested destination or its saved destination", async () => {
  const { alice, dm, call } = await mcpFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const root = await alice.sendMessage(channel.id, "Reports");
  const question = await alice.sendMessage(dm.id, "Please help");
  const background = { ...threadTurn(dm.id, question.id), kind: "unattended" as const };
  const posted = await call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Elsewhere",
      to: { conversationId: channel.id, threadId: root.id },
    },
    background,
  );
  expect(posted).toMatchObject({ conversationId: channel.id, threadId: root.id });
  expect((await messagesIn(channel.id)).map((row) => row.id)).toEqual([root.id, posted.messageId]);
  expect(await f.db.select().from(agentRequests)).toEqual([]);

  const inPlace = await call("reply", { requestId: crypto.randomUUID(), body: "Done" }, background);
  expect(inPlace).toMatchObject({ conversationId: dm.id, threadId: question.id });

  const routine = {
    ...routineTurn({ conversationId: channel.id, threadId: root.id }),
  };
  const sent = await call("reply", { requestId: crypto.randomUUID(), body: "Weekly" }, routine);
  expect(sent).toMatchObject({ conversationId: channel.id, threadId: root.id });
});

test("a call cannot borrow another agent's turn", async () => {
  const { alice, dm, call, turn: contextOf } = await mcpFixture(f);
  const root = await alice.sendMessage(dm.id, "Please help");
  const turn = threadTurn(dm.id, root.id);
  await call("reply", { requestId: crypto.randomUUID(), body: "Mine" }, turn);
  const other = await ownedAgent(f, "alice", "Writer");
  await alice.createConversation({ kind: "agent_dm", agentIds: [other.agentId] });
  expect(
    await rejection(
      executeAgentTool(
        f.db,
        {
          userId: "alice",
          organizationId: f.orgA,
          actorEntityId: other.actorId,
          installationId: other.identity.installationId,
        },
        "reply",
        { requestId: crypto.randomUUID(), body: "Borrowed" },
        await contextOf(turn),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an approved stored post to a task discussion posts once, as the agent, with its turn", async () => {
  const { agent, alice, dm, owner, propose, turn: contextOf } = await mcpFixture(f);
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Task discussion" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Follow up" });
  const conversationId = await repos.tasks.ensureDiscussion(task.entityId);
  const root = await alice.sendMessage(conversationId, "Progress here");
  const background = dmTurn(dm.id, "unattended");
  const requestId = await propose(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Progress to share",
      to: { conversationId, threadId: root.id },
    },
    background,
  );
  expect((await messagesIn(conversationId)).map((row) => row.id)).toEqual([root.id]);
  const { outcome } = (await (await ownerAgentWork(f.db, owner)).approveProposal(requestId)).result;
  const posted = (await messagesIn(conversationId)).filter((row) => row.id !== root.id);
  expect(posted.map((row) => [row.body, row.authorActorEntityId, row.originTurnId])).toEqual([
    ["Progress to share", agent.actorId, (await contextOf(background)).turnId],
  ]);
  expect(outcome).toMatchObject({
    status: "executed",
    receipt: { kind: "message", id: posted[0]!.id, conversationId, threadId: root.id },
    result: { messageId: posted[0]!.id, conversationId, threadId: root.id, questionId: null },
  });
});

for (const expand of [false, true])
  test(`approved task reply uses its fixed thread only with the original audience (expand=${expand})`, async () => {
    const { alice, dm, owner, propose } = await mcpFixture(f);
    const channel = await alice.createConversation({
      kind: "channel",
      name: "bugs",
      private: true,
    });
    const root = await alice.sendMessage(channel.id, "Address bug");
    const project = await f.forActor(f.alice).projects.create({ name: "Bugs" });
    const task = await f.context().createTaskFromMessage({
      requestId: crypto.randomUUID(),
      projectEntityId: project.entityId,
      messageId: root.id,
      title: "Fix address",
      useSourceThreadAsDiscussion: true,
    });
    const id = await propose(
      "reply",
      { requestId: crypto.randomUUID(), to: { recordId: task.entityId }, body: "Reproduced" },
      dmTurn(dm.id),
    );
    if (expand) await alice.addMembers(channel.id, ["bob@example.com"]);
    const { outcome } = (await (await ownerAgentWork(f.db, owner)).approveProposal(id)).result;
    const replies = (await messagesIn(channel.id)).filter((row) => row.threadId === root.id);
    expect(outcome.status).toBe(expand ? "failed" : "executed");
    expect(replies.map((row) => row.body)).toEqual(expand ? [] : ["Reproduced"]);
  });

test("a background turn can post an owner question", async () => {
  const { dm, call } = await mcpFixture(f);
  const turn = dmTurn(dm.id, "unattended");
  const input = {
    requestId: crypto.randomUUID(),
    body: "Should I?",
    ask: { question: "Should I?" },
  };
  const sent = await call("reply", input, turn);
  expect(await call("reply", input, turn)).toEqual(sent);
  expect(await message(sent.messageId)).toMatchObject({ body: "Should I?", conversationId: dm.id });
  expect(await f.db.select().from(agentRequests)).toMatchObject([
    { id: sent.questionId, kind: "question", status: "pending" },
  ]);
  expect(await messagesIn(dm.id)).toHaveLength(1);
});

test("a background reply can share a readable attachment", async () => {
  const { dm, alice, call } = await mcpFixture(f);
  const fileId = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id: fileId,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "findings.txt",
    contentType: "text/plain",
    size: 6,
    objectKey: `objects/${crypto.randomUUID()}`,
    sha256: "a".repeat(64),
  });
  const source = await alice.sendMessage(dm.id, "Share these findings.", undefined, undefined, [
    fileId,
  ]);
  const attachment = source.attachments[0]!;
  const turn = dmTurn(dm.id, "unattended");
  const input = {
    requestId: crypto.randomUUID(),
    body: "Findings attached.",
    attachments: [
      { type: "message_attachment", messageId: source.id, attachmentId: attachment.id },
    ],
  };
  const sent = await call("reply", input, turn);
  expect(await call("reply", input, turn)).toEqual(sent);
  expect(sent.attachments).toMatchObject([{ filename: "findings.txt" }]);
  expect(await message(sent.messageId)).toMatchObject({ conversationId: dm.id });
  expect(await messagesIn(dm.id)).toHaveLength(2);
});

test("only a turn leased by the agent's home desktop, called from that desktop, runs any tool", async () => {
  const { agent, alice, dm, call, pending } = await mcpFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Keep",
  });
  const desktop = await registerDevice(f.db, "alice", {
    installationId: crypto.randomUUID(),
    name: "Desktop",
    platform: "linux",
  });
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: desktop.id })
    .where(eq(userAgents.id, agent.agentId));
  const oldDesktop = { ...dmTurn(dm.id), installationId: agent.identity.installationId };
  const newCaller = { ...dmTurn(dm.id), installationId: desktop.installationId };
  const unknown = { ...dmTurn(dm.id), installationId: crypto.randomUUID() };
  const withoutDevice = { ...dmTurn(dm.id), installationId: undefined };
  for (const turn of [oldDesktop, newCaller, unknown, withoutDevice]) {
    expect(
      await rejection(call("reply", { requestId: crypto.randomUUID(), body: "Stale" }, turn)),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(
        pending(
          "delete_records",
          { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.entityId] },
          turn,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call("list_projects", {}, turn))).toBeInstanceOf(AccessDeniedError);
  }
  expect(await messagesIn(dm.id)).toEqual([]);
  expect(await f.db.select().from(agentRequests)).toEqual([]);

  const root = await alice.sendMessage(dm.id, "Please help");
  const home = {
    ...threadTurn(dm.id, root.id),
    installationId: desktop.installationId,
    leaseDeviceId: desktop.id,
  };
  await call("reply", { requestId: crypto.randomUUID(), body: "Moved" }, home);
  expect((await messagesIn(dm.id)).map((row) => row.body)).toEqual(["Please help", "Moved"]);
  expect((await call("list_projects", {}, home)).items).toHaveLength(1);
});
test("a quiet handoff turn cannot publish but can read", async () => {
  const { dm, call } = await mcpFixture(f);
  await f.forActor(f.alice).projects.create({ name: "Work" });
  const handoff = { ...dmTurn(dm.id, "unattended"), handoff: true };
  expect(
    await rejection(
      call("reply", { requestId: crypto.randomUUID(), body: "Handing off" }, handoff),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await messagesIn(dm.id)).toEqual([]);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect((await call("list_projects", {}, handoff)).items).toMatchObject([{ name: "Work" }]);
  expect((await call("read_conversation", { conversationId: dm.id }, handoff)).items).toEqual([]);
});

test("reply.ask anchors one async question to the reply", async () => {
  const { alice, dm, call, turn: contextOf } = await mcpFixture(f);
  const root = await alice.sendMessage(dm.id, "Please help");
  const turn = threadTurn(dm.id, root.id);
  const sent = await call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "One question",
      ask: { question: "Which plan?", options: [{ label: "A" }, { label: "B" }] },
    },
    turn,
  );
  const [request] = await f.db
    .select()
    .from(agentRequests)
    .where(eq(agentRequests.id, sent.questionId!));
  expect(request).toMatchObject({
    kind: "question",
    mode: "async",
    status: "pending",
    turnId: (await contextOf(turn)).turnId,
    sessionKey: turn.key,
    anchorMessageId: sent.messageId,
    conversationId: dm.id,
  });
  expect(request!.payload).toMatchObject({
    type: "questions",
    questions: [{ question: "Which plan?", multiSelect: false, allowCustom: true }],
  });
});

test("update_tasks requires a requestId and replays the same change", async () => {
  const { call, dm } = await mcpFixture(f);
  const turn = dmTurn(dm.id);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = (
    await call(
      "create_tasks",
      { requestId: crypto.randomUUID(), records: [{ projectId: project.entityId, title: "Task" }] },
      turn,
    )
  ).records[0]!.detail;
  expect(
    await rejection(
      call(
        "update_tasks",
        { updates: [{ recordId: task.id, changes: { status: "completed" } }] },
        turn,
      ),
    ),
  ).toBeInstanceOf(ZodError);
  const input = {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: task.id, changes: { priority: "high" } }],
  };
  const updated = (await call("update_tasks", input, turn)).records[0]!.detail;
  await f.forActor(f.alice).tasks.update(task.id, { priority: "low" });
  expect((await call("update_tasks", input, turn)).records[0]!.detail).toEqual(updated);
  expect(detail("task", await call("get_records", { recordId: task.id }, turn)).priority).toBe(
    "low",
  );
  expect(
    await rejection(
      call(
        "update_tasks",
        { ...input, updates: [{ ...input.updates[0], changes: { priority: "urgent" } }] },
        turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("a call that waits stores the exact call once", async () => {
  const { dm, pending } = await mcpFixture(f);
  const turn = dmTurn(dm.id);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const tasks = f.forActor(f.alice).tasks;
  const task = await tasks.create({ projectEntityId: project.entityId, title: "Plan" });
  const other = await tasks.create({ projectEntityId: project.entityId, title: "Other" });
  const input = { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.entityId] };
  const requestId = await pending("delete_records", input, turn);
  const requests = await f.db.select().from(agentRequests);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    id: requestId,
    kind: "proposal",
    mode: "async",
    proposedAction: {
      tool: "delete_records",
      input: { recordType: "task", recordIds: [task.entityId] },
    },
    payload: { type: "proposal", summary: "Delete 1 task" },
    conversationId: dm.id,
  });
  expect(requests[0]!.actionHash).toMatch(/^[0-9a-f]{64}$/);
  expect(
    await rejection(pending("delete_records", { ...input, recordIds: [other.entityId] }, turn)),
  ).toBeInstanceOf(ConflictError);
});

test("a reply with a mention it cannot carry says that the mention is the problem", async () => {
  const { alice, dm, call } = await mcpFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const root = await alice.sendMessage(channel.id, "Launch plan");
  const question = await alice.sendMessage(dm.id, "Please help");
  const error = await rejection(
    call(
      "reply",
      { requestId: crypto.randomUUID(), body: `See @[thread:${root.id}]` },
      threadTurn(dm.id, question.id),
    ),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("one of its @[...] mentions cannot be used here");
  expect((await messagesIn(dm.id)).map((row) => row.id)).toEqual([question.id]);
});
