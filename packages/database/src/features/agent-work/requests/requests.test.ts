import { staleProposalError } from "@substrate/contracts/agent-work";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import {
  agentRequests,
  agentRoutines,
  agentSessions,
  agentTurns,
  agentTurnSourceMessages,
  agentWorkItems,
  messagingConversations,
  messagingMessages,
  workspaceTasks,
  userAgents,
} from "../../../schema";
import {
  agentWorkFixture,
  deviceAgentWork,
  ownerAgentWork,
} from "../../../testing/agent-work/agent-work";
import { dmTurn, routineTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { createAgentRepository } from "../../agents/repository";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { changeObjectFieldAvailability } from "../../objects/field-availability";
import { createAsyncRequest } from "./async-requests";
import { approveProposalInTransaction, declineProposalInTransaction } from "./decisions";
import { expect, spyOn, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";

const f = setupDatabase();

test("proposals reject People and record patches and recheck scalar eligibility before approval", async () => {
  const x = await agentWorkFixture(f);
  const ctx = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Original" });
  const field = crypto.randomUUID();
  const relation = crypto.randomUUID();
  const people = crypto.randomUUID();
  await provisionExtensionFields(ctx, {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [
      { id: field, type: "text", name: "Region", multiline: false },
      { id: relation, type: "record", name: "Related", types: ["company"], multiple: false },
      { id: people, type: "record", name: "Reviewers", types: ["actor"], multiple: true },
    ],
  });
  const propose = (patch: { clear: string[] } | { set: Record<string, string[]> }) =>
    x.propose(
      "update_companies",
      {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: company.entityId,
            changes: {
              name: "Changed",
              extensions: {
                expectedSchemaVersion: 1,
                expectedVersion: 0,
                ...patch,
              },
            },
          },
        ],
      },
      dmTurn(x.dm.id),
    );
  for (const [id, target] of [
    [relation, company.entityId],
    [people, f.bob],
  ] as const) {
    expect(await rejection(propose({ clear: [id] }))).toBeInstanceOf(ValidationError);
    expect(await rejection(propose({ set: { [id]: [target] } }))).toBeInstanceOf(ValidationError);
  }
  const proposal = await propose({ clear: [field] });
  await changeObjectFieldAvailability(ctx, {
    objectKey: "company",
    fieldId: field,
    action: "retire",
    expectedSchemaVersion: 1,
  });
  const work = await ownerAgentWork(f.db, x.owner);
  expect((await work.approveProposal(proposal)).result.status).toBe("failed");
  expect((await f.forActor(f.alice).companies.getCompany(company.entityId)).company.name).toBe(
    "Original",
  );
});

for (const change of ["pause", "expire", "revise", "delete", "stop", "disable"] as const) {
  test(`routine approval uses work controls, not schedule state: ${change}`, async () => {
    const x = await agentWorkFixture(f);
    const tasks = workspaceTasks(f.orgA);
    const project = await f.forActor(f.alice).projects.create({ name: "Work" });
    const task = await f.forActor(f.alice).tasks.create({
      projectEntityId: project.entityId,
      title: "Draft",
    });
    const spec = routineTurn({ conversationId: x.dm.id, threadId: null });
    const proposal = await x.propose(
      "update_tasks",
      {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: task.entityId, changes: { status: "completed" } }],
      },
      spec,
    );
    const changes = {
      pause: { enabled: false },
      expire: { expiresAt: new Date(0) },
      revise: { revision: 2, approvedRevision: 2 },
    };
    if (change === "stop") {
      const context = await x.turn(spec);
      await f.db
        .update(agentTurns)
        .set({ interruption: "stop" })
        .where(eq(agentTurns.id, context.turnId));
    } else if (change === "disable")
      await f.db
        .update(userAgents)
        .set({ enabled: false })
        .where(eq(userAgents.id, x.agent.agentId));
    else if (change === "delete")
      await f.db.delete(agentRoutines).where(eq(agentRoutines.userAgentId, x.agent.agentId));
    else
      await f.db
        .update(agentRoutines)
        .set(changes[change])
        .where(eq(agentRoutines.userAgentId, x.agent.agentId));
    const work = await ownerAgentWork(f.db, x.owner);
    if (change === "stop" || change === "disable") {
      expect((await work.approveProposal(proposal)).result.status).toBe("failed");
      expect(
        (await f.db.select().from(tasks).where(eq(tasks.entityId, task.entityId)))[0]!.status,
      ).toBe("not_started");
      expect(await wakesFor(proposal)).toEqual([]);
      return;
    }
    expect((await work.approveProposal(proposal)).result.status).toBe("executed");
    expect(
      (await f.db.select().from(tasks).where(eq(tasks.entityId, task.entityId)))[0]!.status,
    ).toBe("completed");
    expect(await wakesFor(proposal)).toHaveLength(1);
    expect(await rejection(work.approveProposal(proposal))).toBeInstanceOf(ConflictError);
  });
}

test("equivalent proposals reuse a pending decision and respect a decline until the target changes", async () => {
  const { dm, owner, propose } = await agentWorkFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Delivery" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Old title" });
  const turn = dmTurn(dm.id, "unattended");
  const ask = () =>
    propose(
      "update_tasks",
      {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: task.entityId, changes: { status: "completed" } }],
      },
      turn,
    );
  const first = await ask();
  expect(await ask()).toBe(first);
  await (await ownerAgentWork(f.db, owner)).declineProposal(first);
  await f.db
    .update(agentRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentRequests.id, first));
  expect(await rejection(ask())).toBeInstanceOf(ValidationError);
  await alice.tasks.update(task.entityId, { title: "New evidence" });
  expect(await ask()).not.toBe(first);
});

test("concurrent proposals share one deadline and an expired approval cannot publish or wake", async () => {
  const { dm, owner, alice, propose, turn } = await agentWorkFixture(f);
  const root = await alice.sendMessage(dm.id, "Review this");
  const spec = dmTurn(dm.id, "unattended");
  const { turnId } = await turn(spec);
  const ask = () => propose("reply", reply(dm.id, "Draft", root.id), spec);
  const [first, second] = await Promise.all([ask(), ask()]);
  expect(second).toBe(first);
  await f.db
    .update(agentTurns)
    .set({ usage: { totalTokens: 123 } })
    .where(eq(agentTurns.id, turnId));
  const work = await ownerAgentWork(f.db, owner);
  const view = (await work.listNeedsYou()).requests.find((item) => item.id === first)!;
  expect(Date.parse(view.expiresAt!) - Date.parse(view.createdAt)).toBe(86_400_000);
  expect(view.proposal?.context).toMatchObject({ turnTokens: 123, messages: 1 });
  await f.db
    .update(agentRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentRequests.id, first));
  expect(await rejection(work.approveProposal(first))).toBeInstanceOf(ConflictError);
  expect(await wakesFor(first)).toEqual([]);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);
  expect(await ask()).not.toBe(first);
});

test("revoking a task invalidates its proposed send even when the task is not a tool target", async () => {
  const { agent, dm, owner, alice, propose } = await agentWorkFixture(f);
  const repo = f.forActor(f.alice);
  const project = await repo.projects.create({ name: "Delivery" });
  const task = await repo.tasks.create({
    title: "Plan",
    projectEntityId: project.entityId,
    assigneeActorEntityId: agent.actorId,
  });
  const root = await alice.sendMessage(dm.id, "Updates");
  const id = await propose("reply", reply(dm.id, "Draft", root.id), {
    key: `task:${task.entityId}`,
    kind: "unattended",
    origin: null,
    destination: { conversationId: dm.id, threadId: null },
  });
  await repo.tasks.update(task.entityId, { assigneeActorEntityId: null });
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.approveProposal(id)).result.outcome.status).toBe("failed");
  expect(await wakesFor(id)).toEqual([]);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);
});

test("adding a reader invalidates a private channel draft even when its privacy flag stays the same", async () => {
  const { dm, owner, alice, propose } = await agentWorkFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "plans", private: true });
  const root = await alice.sendMessage(channel.id, "Plans");
  const id = await propose(
    "reply",
    reply(channel.id, "Draft", root.id),
    dmTurn(dm.id, "unattended"),
  );
  await alice.addMembers(channel.id, ["bob@example.com"]);
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.approveProposal(id)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);
});

test("approval binds the source evidence separately from the destination draft", async () => {
  const { dm, owner, alice, propose, turn } = await agentWorkFixture(f);
  const source = await alice.sendMessage(dm.id, "The release is ready.");
  const channel = await alice.createConversation({ kind: "channel", name: "release" });
  const root = await alice.sendMessage(channel.id, "Release notes");
  const spec = dmTurn(dm.id, "unattended");
  const { turnId } = await turn(spec);
  await f.db.insert(agentTurnSourceMessages).values({
    organizationId: owner.organizationId,
    turnId,
    conversationId: dm.id,
    messageId: source.id,
  });
  const id = await propose("reply", reply(channel.id, "Ready", root.id), spec);
  const work = await ownerAgentWork(f.db, owner);
  const context = async () =>
    (await work.listNeedsYou()).requests.find((row) => row.id === id)?.proposal?.context;
  expect((await context())?.evidence).toBe("The release is ready.");
  await f.db
    .update(messagingMessages)
    .set({ body: "Wait", editedAt: new Date() })
    .where(eq(messagingMessages.id, source.id));
  expect((await context())?.evidence).toBeNull();
  expect((await work.approveProposal(id)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);
});

const approval = {
  type: "approval" as const,
  title: "Allow Bash?",
  detail: "rm -rf build",
  options: [
    { id: "allow", label: "Approve", style: "approve" as const },
    { id: "deny", label: "Decline", style: "deny" as const },
  ],
};

const wakesFor = (requestId: string) =>
  f.db
    .select({ source: agentWorkItems.source, sessionKey: agentSessions.key })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(sql`${agentWorkItems.sourceRef}->>'requestId' = ${requestId}`);

test("a harness agent's request without a turn is refused: only an external agent asks without one", async () => {
  const { agent, owner } = await agentWorkFixture(f);
  const refused = await rejection(
    createAsyncRequest(f.db, {
      organizationId: owner.organizationId,
      userAgentId: agent.agentId,
      ownerUserId: owner.userId,
      agentActorEntityId: agent.actorId,
      origin: { itemId: null },
      place: { conversationId: null, threadId: null, anchorMessageId: null },
      request: { kind: "question", payload: approval },
    }),
  );
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toContain("needs the turn");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

async function blocking() {
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const input = {
    turnId: (await fixture.turn(turn)).turnId,
    epoch: 0,
    kind: "permission" as const,
    mode: "blocking" as const,
    nativeRequestId: "native-1",
    conversationId: fixture.dm.id,
    payload: approval,
  };
  const device = await deviceAgentWork(f.db, fixture.agent.identity);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const request = (await device.openRequest(input)).result;
  return { ...fixture, device, work, input, request };
}

test("a blocking request opens once, the first answer wins, and the home device delivers it", async () => {
  const { agent, device, work, input, request } = await blocking();
  expect((await device.openRequest(input)).result).toEqual(request);

  expect(
    await rejection(work.respondToRequest(request.id, { type: "approval", optionId: "sudo" })),
  ).toBeInstanceOf(ValidationError);
  await work.respondToRequest(request.id, { type: "approval", optionId: "deny" });
  expect(
    await rejection(work.respondToRequest(request.id, { type: "approval", optionId: "allow" })),
  ).toBeInstanceOf(ConflictError);
  expect(await wakesFor(request.id)).toEqual([]);

  expect(await device.requestAnswers()).toEqual([
    {
      requestId: request.id,
      userAgentId: agent.agentId,
      turnId: input.turnId,
      nativeRequestId: "native-1",
      response: { type: "approval", optionId: "deny" },
    },
  ]);
  const closes = [
    (await device.closeRequest(request.id, "delivered")).result,
    (await device.closeRequest(request.id, "delivered")).result,
  ];
  expect(closes).toEqual([{ changed: true }, { changed: false }]);
  expect(await device.requestAnswers()).toEqual([]);
});

test("an answer whose callback went away is undelivered and kept; an unanswered one is orphaned", async () => {
  const { device, work, dm, input, request } = await blocking();
  await work.respondToRequest(request.id, { type: "approval", optionId: "allow" });
  expect((await device.closeRequest(request.id, "orphaned")).result).toEqual({
    changed: true,
  });
  const [answered] = await work.listConversationRequests(dm.id);
  expect(answered).toMatchObject({
    id: request.id,
    status: "undelivered",
    response: { type: "approval", optionId: "allow" },
  });
  expect(await device.requestAnswers()).toEqual([]);

  const open = (await device.openRequest({ ...input, nativeRequestId: "native-2" })).result;
  expect((await device.closeRequest(open.id, "orphaned")).result).toEqual({
    changed: true,
  });
  const [row] = await f.db
    .select({ status: agentRequests.status })
    .from(agentRequests)
    .where(eq(agentRequests.id, open.id));
  expect(row).toEqual({ status: "orphaned" });
});

test("an expired blocking request cannot be answered", async () => {
  const { work, request } = await blocking();
  await f.db
    .update(agentRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentRequests.id, request.id));
  expect(
    await rejection(work.respondToRequest(request.id, { type: "approval", optionId: "allow" })),
  ).toBeInstanceOf(ConflictError);
});

test("a stopping or expired-lease turn cannot open a new blocking request", async () => {
  const { device, input } = await blocking();
  await f.db.update(agentTurns).set({ status: "stopping" }).where(eq(agentTurns.id, input.turnId));
  expect(
    await rejection(device.openRequest({ ...input, nativeRequestId: "stopping-req" })),
  ).toBeInstanceOf(ConflictError);

  await f.db
    .update(agentTurns)
    .set({ status: "running", leaseExpiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentTurns.id, input.turnId));
  expect(
    await rejection(device.openRequest({ ...input, nativeRequestId: "expired-lease-req" })),
  ).toBeInstanceOf(ConflictError);
});

test("other people cannot see or answer someone's requests, or act as their device", async () => {
  const { dm, input, request } = await blocking();
  const bob = { userId: "bob", organizationId: f.orgA };
  const bobWork = await ownerAgentWork(f.db, bob);
  expect(
    await rejection(bobWork.respondToRequest(request.id, { type: "approval", optionId: "allow" })),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await bobWork.listNeedsYou()).requests).toEqual([]);
  expect(await bobWork.listConversationRequests(dm.id)).toEqual([]);
  const bobDevice = { ...bob, installationId: crypto.randomUUID() };
  expect(
    await rejection(deviceAgentWork(f.db, bobDevice).then((device) => device.openRequest(input))),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an async question's answer wakes the agent exactly once in the question's session", async () => {
  const { dm, owner, alice, call } = await agentWorkFixture(f);
  const root = await alice.sendMessage(dm.id, "Please help");
  const turn = threadTurn(dm.id, root.id);
  const reply = await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Which week?", ask: { question: "Which week?" } },
    turn,
  );
  const work = await ownerAgentWork(f.db, owner);
  const [view] = (await work.listNeedsYou()).requests;
  expect(view).toMatchObject({
    id: reply.questionId,
    kind: "question",
    mode: "async",
    place: { access: "visible", conversationId: dm.id, anchorMessageId: reply.messageId },
  });
  const answer = { type: "questions" as const, answers: { answer: ["Next week"] } };
  await work.respondToRequest(reply.questionId!, answer);
  expect(await rejection(work.respondToRequest(reply.questionId!, answer))).toBeInstanceOf(
    ConflictError,
  );
  expect(await wakesFor(reply.questionId!)).toEqual([{ source: "answer", sessionKey: turn.key }]);
  expect((await work.listNeedsYou()).requests).toEqual([]);
});

const reply = (conversationId: string, body: string, threadId: string) => ({
  requestId: crypto.randomUUID(),
  body,
  to: { conversationId, threadId },
});

test("a decision claims an owned proposal in its update; only a failed claim reads it to pick the error", async () => {
  const { dm, owner, alice, propose } = await agentWorkFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const root = await alice.sendMessage(channel.id, "Updates here");
  const turn = dmTurn(dm.id, "unattended");
  const proposalId = await propose("reply", reply(channel.id, "Draft", root.id), turn);
  const recorded = recordQueries();
  await recorded.db.transaction((tx) => declineProposalInTransaction(tx, owner, proposalId));
  expect(
    recorded.queries.filter(
      (query) => query.startsWith("select") && query.includes('from "agent_requests" where'),
    ),
  ).toEqual([]);
  expect(
    await rejection(f.db.transaction((tx) => declineProposalInTransaction(tx, owner, proposalId))),
  ).toBeInstanceOf(ConflictError);
  const other = await propose("reply", reply(channel.id, "Other", root.id), turn);
  expect(
    await rejection(
      f.db.transaction((tx) =>
        approveProposalInTransaction(tx, { ...owner, userId: "bob" }, other),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("approving a proposal runs the exact call once, even when approved twice at once", async () => {
  const { dm, owner, alice, propose, turn: contextOf } = await agentWorkFixture(f);
  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const root = await alice.sendMessage(channel.id, "Updates here");
  const turn = dmTurn(dm.id, "unattended");
  const proposalId = await propose("reply", reply(channel.id, "Weekly summary", root.id), turn);
  const work = await ownerAgentWork(f.db, owner);
  const results = await Promise.allSettled([
    work.approveProposal(proposalId),
    work.approveProposal(proposalId),
  ]);
  const approved = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value.result] : [],
  );
  expect(approved).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
    ConflictError,
  );
  const posted = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.threadId, root.id));
  expect(posted.map((message) => [message.body, message.originTurnId])).toEqual([
    ["Weekly summary", (await contextOf(turn)).turnId],
  ]);
  expect(approved[0]!.outcome).toEqual({
    status: "executed",
    receipt: { kind: "message", id: posted[0]!.id, conversationId: channel.id, threadId: root.id },
    result: {
      messageId: posted[0]!.id,
      conversationId: channel.id,
      threadId: root.id,
      questionId: null,
      createdAt: posted[0]!.createdAt.toISOString(),
      attachments: [],
    },
  });
  expect(await wakesFor(proposalId)).toEqual([{ source: "approval_result", sessionKey: turn.key }]);
});

test("a changed draft cannot run under the original action hash", async () => {
  const { dm, owner, alice, propose } = await agentWorkFixture(f);
  const root = await alice.sendMessage(dm.id, "Review");
  const id = await propose("reply", reply(dm.id, "Original", root.id), dmTurn(dm.id));
  await f.db
    .update(agentRequests)
    .set({
      proposedAction: {
        tool: "reply",
        input: { body: "Changed", to: { conversationId: dm.id, threadId: root.id } },
      },
    })
    .where(eq(agentRequests.id, id));
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.approveProposal(id)).result.outcome.status).toBe("failed");
  expect(await wakesFor(id)).toEqual([]);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);
});

test("a proposal stores the call without its requestId, under the tool's title", async () => {
  const { dm, propose } = await agentWorkFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const proposalId = await propose(
    "create_tasks",
    {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Checklist" }],
    },
    dmTurn(dm.id, "unattended"),
  );
  const [row] = await f.db.select().from(agentRequests).where(eq(agentRequests.id, proposalId));
  expect(row).toMatchObject({
    kind: "proposal",
    mode: "async",
    payload: { type: "proposal", summary: "Create tasks" },
    proposedAction: {
      tool: "create_tasks",
      input: { records: [{ projectId: project.entityId, title: "Checklist" }] },
    },
    targetBasis: { entities: { [project.entityId]: expect.any(String) }, conversations: {} },
  });
  expect(row!.proposedAction!.input).not.toHaveProperty("requestId");
});

test("an executed proposal is listed in the conversation it posted to, for its owner only", async () => {
  const { dm, owner, alice, bob, propose } = await agentWorkFixture(f);
  const target = await bob.createConversation({
    kind: "channel",
    name: "team",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(target.id, "Updates here");
  const proposalId = await propose(
    "reply",
    reply(target.id, "Update", root.id),
    dmTurn(dm.id, "unattended"),
  );
  const work = await ownerAgentWork(f.db, owner);
  expect(await work.listConversationRequests(target.id)).toEqual([]);
  const { outcome } = (await work.approveProposal(proposalId)).result;
  const listed = await work.listConversationRequests(target.id);
  expect(listed.map((view) => [view.id, view.proposal?.outcome])).toEqual([[proposalId, outcome]]);
  expect(listed[0]!.place).toMatchObject({ access: "visible", conversationId: dm.id });
  expect((await work.conversationWork(target.id)).requests).toEqual(listed);

  await bob.sendMessage(target.id, "Thanks");
  const bobWork = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await bobWork.listConversationRequests(target.id)).toEqual([]);
  await alice.leaveConversation(target.id);
  expect(await work.listConversationRequests(target.id)).toEqual([]);
});

test("a task proposal's receipt names the task's project", async () => {
  const { dm, owner, propose } = await agentWorkFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const proposalId = await propose(
    "create_tasks",
    {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Checklist" }],
    },
    dmTurn(dm.id, "unattended"),
  );
  const { outcome } = (await (await ownerAgentWork(f.db, owner)).approveProposal(proposalId))
    .result;
  const tasks = workspaceTasks(f.orgA);
  const [task] = await f.db.select().from(tasks).where(eq(tasks.projectEntityId, project.entityId));
  expect(outcome).toMatchObject({
    status: "executed",
    receipt: { kind: "record", entityType: "task", entityId: task!.entityId },
  });
});

test("a proposal cannot name a record the agent cannot read", async () => {
  const { dm, alice, bob, propose } = await agentWorkFixture(f);
  const turn = dmTurn(dm.id, "unattended");
  const outside = f.forActor(f.outsider, f.orgB);
  const hidden = await outside.projects.create({ name: "Other org" });
  const secret = await bob.createConversation({
    kind: "channel",
    name: "bob",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(secret.id, "Private");
  await alice.leaveConversation(secret.id);
  const before = await f.db.select().from(agentRequests);
  expect(
    await rejection(
      propose(
        "create_tasks",
        {
          requestId: crypto.randomUUID(),
          records: [{ projectId: hidden.entityId, title: "Peek" }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(propose("reply", reply(secret.id, "Hi", root.id), turn))).toBeInstanceOf(
    AccessDeniedError,
  );
  const own = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: own.entityId,
    title: "Draft",
  });
  const hiddenTask = await outside.tasks.create({
    projectEntityId: hidden.entityId,
    title: "Secret",
  });
  expect(
    await rejection(
      propose(
        "update_record_links",
        {
          requestId: crypto.randomUUID(),
          updates: [
            {
              recordId: task.entityId,
              relation: "blocks",
              otherRecordId: hiddenTask.entityId,
              linked: true,
            },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentRequests)).toEqual(before);
});

test("approval checks access again and records a failure; decline runs nothing", async () => {
  const { dm, owner, alice, bob, propose } = await agentWorkFixture(f);
  const shared = await bob.createConversation({
    kind: "channel",
    name: "bob",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(shared.id, "Updates here");
  const turn = dmTurn(dm.id, "unattended");
  const post = await propose("reply", reply(shared.id, "Hello", root.id), turn);
  await alice.leaveConversation(shared.id);
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.approveProposal(post)).result.outcome).toEqual({
    status: "failed",
    error: "The target no longer exists or is no longer available.",
  });
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);

  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const create = await propose(
    "create_tasks",
    {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Write checklist" }],
    },
    turn,
  );
  expect((await work.declineProposal(create)).result).toEqual({
    status: "resolved",
    outcome: { status: "declined" },
  });
  expect(await rejection(work.approveProposal(create))).toBeInstanceOf(ConflictError);
  const tasks = workspaceTasks(f.orgA);
  expect(
    await f.db.select().from(tasks).where(eq(tasks.projectEntityId, project.entityId)),
  ).toEqual([]);
  expect(await wakesFor(create)).toEqual([]);
  const bobWork = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await rejection(bobWork.approveProposal(post))).toBeInstanceOf(AccessDeniedError);
});

test("removing an agent cancels its pending question and proposal, and Needs you no longer lists them", async () => {
  const { owner, bob, call, propose, agent } = await agentWorkFixture(f);
  const shared = await bob.createConversation({
    kind: "channel",
    name: "plans",
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(shared.id, "Root");
  const turn = threadTurn(shared.id, root.id);
  const asked = await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Which week?", ask: { question: "Which week?" } },
    turn,
  );
  const proposed = await propose("reply", reply(shared.id, "Posting this", root.id), {
    ...turn,
    kind: "unattended",
  });
  const ids = [asked.questionId!, proposed];
  const work = await ownerAgentWork(f.db, owner);
  const listed = async () =>
    (await work.listNeedsYou()).requests.filter((view) => ids.includes(view.id));
  expect(await listed()).toHaveLength(2);

  await createAgentRepository(f.db, "alice", undefined, f.orgA).deleteAgent(agent.agentId);
  const rows = await f.db
    .select({ status: agentRequests.status })
    .from(agentRequests)
    .where(inArray(agentRequests.id, ids));
  expect(rows.map((row) => row.status)).toEqual(["cancelled", "cancelled"]);
  expect(await listed()).toEqual([]);
  // A cancelled request gives the removed agent no work.
  expect(await wakesFor(proposed)).toEqual([]);
});

test("after the owner leaves, a request is a placeholder without IDs, text or proposal", async () => {
  const { owner, alice, bob, dm, call, propose } = await agentWorkFixture(f);
  const shared = await bob.createConversation({
    kind: "channel",
    name: "secret-plans",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(shared.id, "Root of the secret thread");
  const target = await bob.createConversation({
    kind: "channel",
    name: "secret-target",
    private: true,
    emails: ["alice@example.com"],
  });
  const targetRoot = await bob.sendMessage(target.id, "Updates here");
  const turn = threadTurn(shared.id, root.id);
  const asked = await call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Secret question body",
      ask: { question: "Secret question?", options: [{ label: "Secret option" }] },
    },
    turn,
  );
  const proposed = await propose("reply", reply(target.id, "Secret action body", targetRoot.id), {
    ...turn,
    kind: "unattended",
  });
  const fromDm = await propose(
    "reply",
    reply(target.id, "Secret target body", targetRoot.id),
    dmTurn(dm.id, "unattended"),
  );
  await alice.leaveConversation(shared.id);
  await alice.leaveConversation(target.id);

  const views = (await (await ownerAgentWork(f.db, owner)).listNeedsYou()).requests;
  const byId = new Map(views.map((view) => [view.id, view]));
  for (const id of [asked.questionId!, proposed]) {
    expect(byId.get(id)!.place).toEqual({ access: "hidden" });
    for (const field of ["sessionKey", "payload", "response", "proposal"])
      expect(byId.get(id)).not.toHaveProperty(field);
  }
  expect(byId.get(fromDm)).toMatchObject({
    place: { access: "visible", conversationId: dm.id },
    payload: { type: "proposal", summary: "Reply" },
    proposal: null,
  });
  const text = JSON.stringify(views);
  for (const secret of ["secret", "Secret", shared.id, root.id, target.id, asked.messageId])
    expect(text).not.toContain(secret);
});

test("an approval runs only while the target is as it was proposed", async () => {
  const { dm, owner, alice, propose } = await agentWorkFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Draft",
  });
  const turn = dmTurn(dm.id, "unattended");
  const complete = () =>
    propose(
      "update_tasks",
      {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: task.entityId, changes: { status: "completed" } }],
      },
      turn,
    );
  const update = await complete();
  await f.forActor(f.alice).tasks.update(task.entityId, { priority: "high" });
  const stale = { status: "failed" as const, error: staleProposalError };
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.approveProposal(update)).result).toEqual({
    status: "failed",
    outcome: stale,
  });
  const tasks = workspaceTasks(f.orgA);
  const [row] = await f.db.select().from(tasks).where(eq(tasks.entityId, task.entityId));
  expect(row).toMatchObject({ status: "not_started", priority: "high" });
  expect(await wakesFor(update)).toEqual([]);

  const channel = await alice.createConversation({ kind: "channel", name: "general" });
  const root = await alice.sendMessage(channel.id, "Updates here");
  const post = await propose("reply", reply(channel.id, "Hello", root.id), turn);
  await f.db
    .update(messagingConversations)
    .set({ private: true })
    .where(eq(messagingConversations.id, channel.id));
  expect((await work.approveProposal(post)).result.outcome).toEqual(stale);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);

  const fresh = await complete();
  expect((await work.approveProposal(fresh)).result.status).toBe("executed");
  const [done] = await f.db.select().from(tasks).where(eq(tasks.entityId, task.entityId));
  expect(done!.status).toBe("completed");
});

test("an approval fails when the target changes after its last check, before its write", async () => {
  const { dm, owner, propose } = await agentWorkFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Draft",
  });
  const update = await propose(
    "update_tasks",
    {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: task.entityId, changes: { title: "Done" } }],
    },
    dmTurn(dm.id, "unattended"),
  );
  // SAFETY: the descriptor holds the real method, which the spy below replaces.
  const read = Object.getOwnPropertyDescriptor(RepositoryContext.prototype, "requireAccessAll")!
    .value as RepositoryContext["requireAccessAll"];
  let armed = true;
  const spy = spyOn(RepositoryContext.prototype, "requireAccessAll").mockImplementation(
    // SAFETY: the wrapper returns what the real method returns for the same arguments.
    async function (this: RepositoryContext, ...[ids, minimum, options]: Parameters<typeof read>) {
      const access = await read.call(this, ids, minimum, options);
      if (armed && minimum === "view" && ids.includes(task.entityId)) {
        armed = false;
        await f.forActor(f.alice).tasks.update(task.entityId, { priority: "high" });
      }
      return access;
    } as typeof read,
  );
  try {
    const { outcome } = (await (await ownerAgentWork(f.db, owner)).approveProposal(update)).result;
    expect(armed).toBe(false);
    expect(outcome).toEqual({ status: "failed", error: staleProposalError });
  } finally {
    spy.mockRestore();
  }
  expect(await f.forActor(f.alice).tasks.get(task.entityId)).toMatchObject({
    title: "Draft",
    priority: "high",
  });
});

test("a proposal shows only while its target is visible, and the view checks conversations once", async () => {
  const { dm, owner, alice, bob, propose } = await agentWorkFixture(f);
  const open = await alice.createConversation({ kind: "channel", name: "open" });
  const closed = await bob.createConversation({
    kind: "channel",
    name: "closed",
    private: true,
    emails: ["alice@example.com"],
  });
  const turn = dmTurn(dm.id, "unattended");
  const openRoot = await alice.sendMessage(open.id, "Updates here");
  const closedRoot = await bob.sendMessage(closed.id, "Updates here");
  const toOpen = await propose("reply", reply(open.id, "One", openRoot.id), turn);
  const toClosed = await propose("reply", reply(closed.id, "Two", closedRoot.id), turn);
  await alice.leaveConversation(closed.id);

  const recorded = recordQueries();
  const views = (await (await ownerAgentWork(recorded.db, owner)).listNeedsYou()).requests;
  const byId = new Map(views.map((view) => [view.id, view]));
  expect(byId.get(toOpen)).toMatchObject({
    place: { access: "visible", conversationId: dm.id },
    proposal: { action: { tool: "reply" } },
  });
  expect(byId.get(toClosed)).toMatchObject({
    place: { access: "visible", conversationId: dm.id },
    proposal: null,
  });
  const statement = recorded.queries.find((query) =>
    query.includes('"agent_requests"."target_basis"'),
  )!;
  expect(statement.match(/"discussion_viewer_entity"\."deleted_at" is null/g)).toHaveLength(1);
  expect(statement.length).toBeLessThan(17_000);
});

test("a request in a conversation the owner left shows no name or ID", async () => {
  const { alice, bob, device, work, input } = await blocking();
  const shared = await bob.createConversation({
    kind: "channel",
    name: "secret-plans",
    private: true,
    emails: ["alice@example.com"],
  });
  const hidden = (
    await device.openRequest({
      ...input,
      nativeRequestId: "native-2",
      conversationId: shared.id,
    })
  ).result;
  await alice.leaveConversation(shared.id);
  const views = (await work.listNeedsYou()).requests;
  expect(views.find((view) => view.id === hidden.id)?.place).toEqual({ access: "hidden" });
  expect(JSON.stringify(views)).not.toContain("secret-plans");
  expect(await work.listConversationRequests(shared.id)).toEqual([]);
});
