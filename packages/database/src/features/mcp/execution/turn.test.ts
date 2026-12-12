import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";

import { createDatabase } from "../../../client";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { agentTurns, messagingMessages, userAgents } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { executeAgentTool, executeUserAgentTool } from "../../../testing/agent-work/tool-execution";
import { dmTurn, routineTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { testDatabaseURL } from "../../../testing/database/environment";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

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

test("the server turn decides the session, places, mode and handoff, not the host", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "general" });
  const root = await x.alice.sendMessage(channel.id, "Reports here");
  const question = await x.alice.sendMessage(x.dm.id, "Please help");
  const routine = {
    ...routineTurn({ conversationId: channel.id, threadId: root.id }),
    approvedReport: true,
  };
  const sent = await x.call("reply", { requestId: crypto.randomUUID(), body: "Weekly" }, routine);
  expect(sent.conversationId).toBe(channel.id);
  const elsewhere = await rejection(
    x.call(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Elsewhere",
        to: { conversationId: x.dm.id, threadId: question.id },
      },
      routine,
    ),
  );
  expect(elsewhere).toBeInstanceOf(ValidationError);
});

test("an owner's agent call resolves its agent, workspace and turn in one read", async () => {
  const x = await mcpFixture(f);
  const context = await x.turn(dmTurn(x.dm.id));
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
      query.includes('"agent_turns"') ||
      query.includes('from "user"') ||
      query.startsWith('select "actors".'),
  );
  // Baseline: the agent's actor, its workspace and its turn were three reads.
  expect(identityReads).toHaveLength(1);
  // The same read gives the enabled apps that list_projects needs.
  expect(recorded.queries.filter((query) => query.startsWith('select "app_id"'))).toEqual([]);
  // BEGIN, the identity read, the projects page and COMMIT. Baseline: 5, with an apps read.
  expect(measured.statements).toBe(4);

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

test("audited read-only tools run outside a transaction on read-only connections; others in one", async () => {
  const x = await mcpFixture(f);
  const context = await x.turn(dmTurn(x.dm.id));
  const owner = {
    ...x.owner,
    userAgentId: x.agent.agentId,
    installationId: x.agent.identity.installationId,
  };
  const readOnly = createDatabase({
    connectionString: testDatabaseURL().href,
    maxConnections: 1,
    readOnly: true,
  });
  let transactions = 0;
  const counted = (db: DatabaseExecutor) =>
    new Proxy(db, {
      get(target, property: keyof DatabaseExecutor) {
        if (property === "transaction") transactions++;
        return target[property];
      },
    });
  try {
    const listed = await measureDatabaseWork(() =>
      executeUserAgentTool(
        counted(f.db),
        owner,
        "list_projects",
        {},
        context,
        undefined,
        counted(readOnly.db),
      ),
    );
    expect("output" in listed.result.result && listed.result.result.output).toMatchObject({
      items: [],
    });
    expect(listed.result.hints).toEqual([]);
    expect(transactions).toBe(0);
    // The identity read and the projects page. Baseline: 4, with BEGIN and COMMIT.
    expect(listed.statements).toBe(2);

    // A tool that is not on the audited list keeps its transaction.
    await executeUserAgentTool(
      counted(f.db),
      owner,
      "list_my_work",
      {},
      context,
      undefined,
      counted(readOnly.db),
    );
    expect(transactions).toBe(1);

    // A write on those connections fails instead of running outside a transaction.
    const write = readOnly.db.update(userAgents).set({ name: "Changed" });
    // 25006: read_only_sql_transaction.
    expect((await rejection(write)).cause).toMatchObject({ code: "25006" });
  } finally {
    await readOnly.close();
  }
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
