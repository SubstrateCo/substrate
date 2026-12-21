import { agentToolProvider } from "@substrate/contracts/agent-tools";
import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { AccessDeniedError, ConflictError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { agentRoutines, agentTurns, messagingMessages, userAgents } from "../../../schema";
import { hostWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { hostFixture } from "../../../testing/agent-work/host";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import {
  executeAgentTool,
  executeUserAgentTool,
  unexpectedFileReader,
} from "../../../testing/agent-work/tool-execution";
import { dmTurn, insertTurn, routineTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { executeOwnerInstruction } from "./execution";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a long draft delivers its summary once on a live turn and cannot bypass closure", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Report");
  const spec = threadTurn(x.dm.id, root.id);
  const binding = await x.turn(spec);
  const tools = agentToolProvider({
    workspace: async ({ input }) => ({
      success: true,
      data: await x.call("reply", input, spec),
    }),
  });
  const publish = (requestId: string) =>
    tools.call({
      tool: "reply",
      binding,
      agentId: x.agent.agentId,
      organizationId: x.owner.organizationId,
      sessionId: root.id,
      input: { requestId, body: "a".repeat(29644), fallbackSummary: "Partial report" },
    });
  const requestId = crypto.randomUUID();
  const result = await publish(requestId);
  expect(result.success).toBe(true);
  expect(await publish(requestId)).toEqual(result);
  expect(
    await f.db
      .select({ body: messagingMessages.body })
      .from(messagingMessages)
      .where(eq(messagingMessages.originTurnId, binding.turnId)),
  ).toEqual([{ body: "Partial report" }]);
  await f.db
    .update(agentTurns)
    .set({ status: "completed", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, binding.turnId));
  expect(await rejection(publish(crypto.randomUUID()))).toBeInstanceOf(ConflictError);
});

test("at the operation cap only one plain in-place reply can follow a write", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Create a project");
  const spec = threadTurn(x.dm.id, root.id);
  const context = await x.turn(spec);
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, tools: 1 } })
    .where(eq(userAgents.id, x.agent.agentId));
  const write = { records: [{ name: "Saved" }], requestId: crypto.randomUUID() };
  const saved = await x.call("create_projects", write, spec);
  const reply = () => ({
    requestId: crypto.randomUUID(),
    body: "Work limit reached. Project saved.",
  });
  const blocked: WorkspaceApiRequest["input"][] = [
    { to: { conversationId: x.dm.id } },
    { attachments: [{ type: "uploaded_file", fileId: crypto.randomUUID() }] },
    { topLevel: true },
    { body: `@[agent:${crypto.randomUUID()}] continue` },
    { ask: { question: "Continue?" } },
  ];
  for (const extra of blocked) {
    expect(await rejection(x.call("reply", { ...reply(), ...extra }, spec))).toMatchObject({
      message: expect.stringContaining("one plain reply"),
    });
  }
  expect(await rejection(x.call("reply", { ...reply(), body: "" }, spec))).toMatchObject({
    message: "Set body or include at least one attachment.",
  });
  const inputs = [reply(), reply()];
  const results = await Promise.allSettled(inputs.map((input) => x.call("reply", input, spec)));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const winner = results.findIndex((result) => result.status === "fulfilled");
  expect(results[winner]).toMatchObject({ value: await x.call("reply", inputs[winner]!, spec) });
  expect(await x.call("create_projects", write, spec)).toEqual(saved);
  const messages = await f.db
    .select({ threadId: messagingMessages.threadId })
    .from(messagingMessages)
    .where(eq(messagingMessages.originTurnId, context.turnId));
  expect(messages).toEqual([{ threadId: root.id }]);
  expect(await rejection(x.call("get_me", {}, spec))).toMatchObject({
    message: "This goal has reached its automatic work limit.",
  });
});

test("an expired goal cannot send a final reply or get a prompt to send one", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Status?");
  const spec = threadTurn(x.dm.id, root.id);
  const context = await x.turn(spec);
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, minutes: 1, tools: 1 } })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.db
    .update(agentTurns)
    .set({ goalElapsedMs: 60000, goalToolCalls: 1 })
    .where(eq(agentTurns.id, context.turnId));
  expect(
    await rejection(x.call("reply", { requestId: crypto.randomUUID(), body: "Late" }, spec)),
  ).toMatchObject({
    message: "This goal has reached its automatic work limit.",
  });
});

test("owner operations verify identity and ordinary agent calls work with proactive assistance off", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.alice.sendMessage(x.dm.id, "Make a project");
  const [claimed] = await x.claim();
  const turn = { turnId: claimed!.turn.id, attempt: 1 };
  await (
    await hostWork(f.db, x.agent.identity)
  ).start(turn.turnId, { attempt: 1, droppedItemIds: [] });
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const input = { requestId: crypto.randomUUID(), records: [{ name: "Only this project" }] };
  const run = (owner: typeof x.owner) =>
    executeOwnerInstruction(
      f.db,
      owner,
      caller,
      "create_projects",
      input,
      turn,
      unexpectedFileReader,
    );
  expect(await rejection(run({ ...x.owner, userId: "bob" }))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(run(x.agentIdentity))).toBeInstanceOf(AccessDeniedError);
  const created = await run(x.owner);
  expect(created.result).toMatchObject({
    output: { records: [{ detail: { name: input.records[0]!.name } }] },
  });
  expect((await run(x.owner)).result).toEqual(created.result);
  const next = await executeAgentTool(
    f.db,
    caller,
    "create_projects",
    { requestId: crypto.randomUUID(), records: [{ name: "Another" }] },
    turn,
  );
  expect(next.result).toHaveProperty("output");
  expect((await executeAgentTool(f.db, caller, "list_projects", {}, turn)).result).toHaveProperty(
    "output",
  );
});

test("a stopping turn or an expired lease cannot publish even with the current attempt", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Question");
  for (const change of [{ leaseExpiresAt: new Date(0) }, { status: "stopping" as const }]) {
    const turn = threadTurn(x.dm.id, root.id);
    const context = await x.turn(turn);
    await f.db.update(agentTurns).set(change).where(eq(agentTurns.id, context.turnId));
    expect(
      await rejection(x.call("reply", { requestId: crypto.randomUUID(), body: "Late" }, turn)),
    ).toBeInstanceOf(ConflictError);
  }
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.threadId, root.id)),
  ).toEqual([]);
});

test("disabling the originating routine does not block a running peer turn", async () => {
  const x = await mcpFixture(f);
  const origin = await ownedAgent(f, "alice", "Scheduler");
  const channel = await x.alice.createConversation({ kind: "channel", name: "reports" });
  const root = await insertTurn(f.db, origin, {
    ...routineTurn({ conversationId: channel.id, threadId: null }),
  });
  const peer = dmTurn(x.dm.id, "unattended");
  const context = await x.turn(peer);
  await f.db
    .update(agentTurns)
    .set({ goalTurnId: root.id })
    .where(eq(agentTurns.id, context.turnId));
  const reply = () => x.call("reply", { requestId: crypto.randomUUID(), body: "Update" }, peer);
  expect((await reply()).conversationId).toBe(x.dm.id);
  await f.db
    .update(agentRoutines)
    .set({ enabled: false })
    .where(eq(agentRoutines.userAgentId, origin.agentId));
  expect((await reply()).conversationId).toBe(x.dm.id);
});

for (const change of ["pause", "expire", "revise", "delete"] as const) {
  test(`running routine tools do not depend on the schedule: ${change}`, async () => {
    const x = await mcpFixture(f);
    const spec = routineTurn({ conversationId: x.dm.id, threadId: null });
    const context = await x.turn(spec);
    const changes = {
      pause: { enabled: false },
      expire: { expiresAt: new Date(0) },
      revise: { revision: 2, approvedRevision: 2 },
    };
    if (change === "delete")
      await f.db.delete(agentRoutines).where(eq(agentRoutines.userAgentId, x.agent.agentId));
    else
      await f.db
        .update(agentRoutines)
        .set(changes[change])
        .where(eq(agentRoutines.userAgentId, x.agent.agentId));
    expect((await x.call("list_projects", {}, spec)).items).toEqual([]);
    expect(
      (await x.call("reply", { requestId: crypto.randomUUID(), body: "Still working" }, spec))
        .conversationId,
    ).toBe(x.dm.id);
    await f.db
      .update(agentTurns)
      .set({ interruption: "stop" })
      .where(eq(agentTurns.id, context.turnId));
    expect(
      await rejection(x.call("reply", { requestId: crypto.randomUUID(), body: "Stopped" }, spec)),
    ).toBeInstanceOf(AccessDeniedError);
  });
}

test("every call, read or write, needs a live server turn of the agent", async () => {
  const x = await mcpFixture(f);
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const unknown = { turnId: crypto.randomUUID(), attempt: 1 };
  expect(
    await rejection(executeAgentTool(f.db, caller, "list_projects", {}, unknown)),
  ).toBeInstanceOf(AccessDeniedError);
  const turn = dmTurn(x.dm.id);
  expect((await x.call("list_projects", {}, turn)).items).toEqual([]);
});

test("a turn that ended, or continued as a newer attempt, runs no more calls", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const turn = threadTurn(x.dm.id, root.id);
  const context = await x.turn(turn);
  const reply = (requestId = crypto.randomUUID()) =>
    executeAgentTool(f.db, caller, "reply", { requestId, body: "Late" }, context);
  await f.db.update(agentTurns).set({ attempt: 2 }).where(eq(agentTurns.id, context.turnId));
  expect(await rejection(reply())).toBeInstanceOf(ConflictError);
  await executeAgentTool(
    f.db,
    caller,
    "reply",
    { requestId: crypto.randomUUID(), body: "Resumed" },
    { ...context, attempt: 2 },
  );
  await f.db
    .update(agentTurns)
    .set({ status: "completed", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, context.turnId));
  // Each call starts only when the loop awaits it. Started together in an array, the second could
  // reject before its handler was attached, and Bun then failed the test on that expected error.
  for (const call of [
    reply,
    () => executeAgentTool(f.db, caller, "list_projects", {}, { ...context, attempt: 2 }),
  ])
    expect(await rejection(call())).toBeInstanceOf(ConflictError);
  expect(
    (
      await f.db
        .select()
        .from(messagingMessages)
        .where(eq(messagingMessages.conversationId, x.dm.id))
    ).map((row) => row.body),
  ).toEqual(["Please help", "Resumed"]);
});

test("the server supplies the default report place and explicit destinations still need access", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "general" });
  const root = await x.alice.sendMessage(channel.id, "Reports here");
  const question = await x.alice.sendMessage(x.dm.id, "Please help");
  const routine = {
    ...routineTurn({ conversationId: channel.id, threadId: root.id }),
  };
  const sent = await x.call("reply", { requestId: crypto.randomUUID(), body: "Weekly" }, routine);
  expect(sent.conversationId).toBe(channel.id);
  const elsewhere = await x.call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Elsewhere",
      to: { conversationId: x.dm.id, threadId: question.id },
    },
    routine,
  );
  expect(elsewhere).toMatchObject({ conversationId: x.dm.id, threadId: question.id });
  const hidden = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "Private", private: true });
  expect(
    await rejection(
      x.call(
        "reply",
        {
          requestId: crypto.randomUUID(),
          body: "Forbidden",
          to: { conversationId: hidden.id },
          topLevel: true,
        },
        routine,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an owner's agent call resolves its agent, workspace and turn in one read", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "List my projects");
  const [claimed] = await x.claim();
  const context = { turnId: claimed!.turn.id, attempt: 1 };
  await (
    await hostWork(f.db, x.agent.identity)
  ).start(context.turnId, { attempt: 1, droppedItemIds: [] });
  const owner = {
    ...x.owner,
    userAgentId: x.agent.agentId,
    installationId: x.agent.identity.installationId,
  };
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    executeUserAgentTool(recorded.db, owner, "list_projects", {}, context),
  );
  const { result } = measured.result;
  expect("output" in result && result.output).toMatchObject({ items: [] });
  const identityReads = recorded.queries.filter(
    (query) =>
      (query.startsWith("select") && query.includes('"agent_turns"')) ||
      query.includes('from "user"') ||
      query.startsWith('select "actors".'),
  );
  // Baseline: the agent's actor, its workspace and its turn were three reads.
  expect(identityReads).toHaveLength(1);
  // The same read gives the enabled apps that list_projects needs.
  expect(recorded.queries.filter((query) => query.startsWith('select "app_id"'))).toEqual([]);
  // BEGIN, identity and apps, budget reservation, projects page, COMMIT.
  expect(measured.statements).toBeLessThanOrEqual(5);

  // The agent's workspace fails first, also for an ended turn or input it cannot parse.
  await f.db
    .update(agentTurns)
    .set({ status: "completed", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, context.turnId));
  expect(
    await rejection(executeUserAgentTool(f.db, owner, "list_projects", {}, context)),
  ).toBeInstanceOf(ConflictError);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  const inputs: WorkspaceApiRequest["input"][] = [{}, { limit: "many" }];
  for (const input of inputs)
    expect(
      await rejection(executeUserAgentTool(f.db, owner, "list_projects", input, context)),
    ).toBeInstanceOf(AccessDeniedError);
});

test("interactive reads and writes share the budget and a replay costs no extra call", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Question");
  const spec = threadTurn(x.dm.id, root.id);
  const context = await x.turn(spec);
  const owner = {
    ...x.owner,
    userAgentId: x.agent.agentId,
    installationId: x.agent.identity.installationId,
  };
  await executeUserAgentTool(f.db, owner, "get_me", {}, context, undefined, f.db);
  const input = { requestId: crypto.randomUUID(), body: "Answer" };
  const sent = await x.call("reply", input, spec);
  expect((await x.call("reply", input, spec)).messageId).toBe(sent.messageId);
  const [session] = await f.db
    .select({ calls: agentTurns.goalToolCalls })
    .from(agentTurns)
    .where(eq(agentTurns.id, context.turnId));
  expect(session?.calls).toBe(2);
});

test("a turn leased by another device, or called from one, is refused", async () => {
  const x = await mcpFixture(f);
  const other = { ...dmTurn(x.dm.id), installationId: crypto.randomUUID() };
  expect(await rejection(x.call("list_projects", {}, other))).toBeInstanceOf(AccessDeniedError);
  const bob = {
    ...x.agentIdentity,
    userId: "bob",
    installationId: x.agent.identity.installationId,
  };
  expect(
    await rejection(
      executeAgentTool(f.db, bob, "list_projects", {}, await x.turn(dmTurn(x.dm.id))),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});
