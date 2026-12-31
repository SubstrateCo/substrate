import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { storedFiles } from "../../../core/storage/schema";
import { ConflictError, ValidationError } from "../../../errors";
import { agentTurns, idempotentRequests, workspaceTasks, userAgents } from "../../../schema";
import { hostFixture } from "../../../testing/agent-work/host";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { startTurn } from "../../agent-work/host/lifecycle/lifecycle";
import type { FileContentReader } from "../files";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function attachTextFile(x: Awaited<ReturnType<typeof mcpFixture>>, filename = "notes.txt") {
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename,
      contentType: "text/plain",
      size: 5,
      objectKey: `objects/${crypto.randomUUID()}`,
      sha256: "b".repeat(64),
    })
    .returning();
  const message = await x.alice.sendMessage(x.dm.id, "Read this file", undefined, undefined, [
    file!.id,
  ]);
  return {
    type: "message_attachment" as const,
    messageId: message.id,
    attachmentId: message.attachments[0]!.id,
  };
}

test("concurrent tool calls on the same turn do not block behind goal_tool_calls row lock", async () => {
  const x = await mcpFixture(f);
  const file = await attachTextFile(x);
  const spec = dmTurn(x.dm.id);
  const context = await x.turn(spec);
  const caller = {
    ...x.agentIdentity,
    installationId: x.agent.identity.installationId,
  };

  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const reader: FileContentReader = {
    bytes: async () => {
      entered.resolve();
      await release.promise;
      return new TextEncoder().encode("hello");
    },
    preview: async () => null,
  };

  const first = executeAgentTool(f.db, caller, "read_file", { file }, context, reader);
  try {
    await entered.promise;
    // Must finish while `first` is still paused inside `handler(input)` before `release.resolve()`.
    // Holding the `agent_turns` row lock across `handler(input)` deadlocks this call until release.
    const second = await executeAgentTool(f.db, caller, "get_me", {}, context);
    expect("output" in second.result).toBe(true);
  } finally {
    release.resolve();
  }
  const firstResult = await first;
  expect("output" in firstResult.result).toBe(true);

  const [row] = await f.db
    .select({ calls: agentTurns.goalToolCalls })
    .from(agentTurns)
    .where(eq(agentTurns.id, context.turnId));
  expect(row?.calls).toBe(2);
});

test("hard tool limit is strictly enforced and rolled back under concurrent execution", async () => {
  const x = await mcpFixture(f);
  const file = await attachTextFile(x);
  const project = await f.forActor(f.alice).projects.create({ name: "Budgeted" });
  const spec = dmTurn(x.dm.id);
  const context = await x.turn(spec);
  const caller = {
    ...x.agentIdentity,
    installationId: x.agent.identity.installationId,
  };
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, tools: 1 } })
    .where(eq(userAgents.id, x.agent.agentId));

  // Race #1: Call 1 passes the non-locking pre-check and pauses inside handler; Call 2 commits
  // and consumes the only tool slot; Call 1 resumes and is rejected at final charge.
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const reader: FileContentReader = {
    bytes: async () => {
      entered.resolve();
      await release.promise;
      return new TextEncoder().encode("hello");
    },
    preview: async () => null,
  };
  const first = executeAgentTool(f.db, caller, "read_file", { file }, context, reader);
  const taskInput = {
    requestId: crypto.randomUUID(),
    records: [{ projectId: project.entityId, title: "Winner" }],
  };
  try {
    await entered.promise;
    const second = await executeAgentTool(f.db, caller, "create_tasks", taskInput, context);
    expect("output" in second.result).toBe(true);
  } finally {
    release.resolve();
  }
  const firstError = await rejection(first);
  expect(firstError).toBeInstanceOf(ValidationError);
  expect(firstError.message).toBe("This goal has reached its automatic work limit.");

  const [afterFirst] = await f.db
    .select({ calls: agentTurns.goalToolCalls })
    .from(agentTurns)
    .where(eq(agentTurns.id, context.turnId));
  expect(afterFirst?.calls).toBe(1);
  expect(await f.db.select().from(workspaceTasks(f.orgA))).toHaveLength(1);
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(1);

  // Race #2: Two concurrent writes competing for one remaining tool slot commit exactly one task.
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, tools: 2 } })
    .where(eq(userAgents.id, x.agent.agentId));
  const settled = await Promise.allSettled([
    executeAgentTool(
      f.db,
      caller,
      "create_tasks",
      {
        requestId: crypto.randomUUID(),
        records: [{ projectId: project.entityId, title: "Race A" }],
      },
      context,
    ),
    executeAgentTool(
      f.db,
      caller,
      "create_tasks",
      {
        requestId: crypto.randomUUID(),
        records: [{ projectId: project.entityId, title: "Race B" }],
      },
      context,
    ),
  ]);
  expect(settled.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  const rejected = settled.find((item) => item.status === "rejected");
  expect(rejected?.reason).toBeInstanceOf(ValidationError);
  expect(rejected?.reason).toMatchObject({
    message: "This goal has reached its automatic work limit.",
  });
  const [afterSecond] = await f.db
    .select({ calls: agentTurns.goalToolCalls })
    .from(agentTurns)
    .where(eq(agentTurns.id, context.turnId));
  expect(afterSecond?.calls).toBe(2);
  expect(await f.db.select().from(workspaceTasks(f.orgA))).toHaveLength(2);
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(2);
});

test("already-exhausted goal fails fast without running handler or reader, while replays still succeed", async () => {
  const x = await mcpFixture(f);
  const file = await attachTextFile(x);
  const project = await f.forActor(f.alice).projects.create({ name: "FastFail" });
  const spec = dmTurn(x.dm.id);
  const context = await x.turn(spec);
  const caller = {
    ...x.agentIdentity,
    installationId: x.agent.identity.installationId,
  };
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, tools: 1 } })
    .where(eq(userAgents.id, x.agent.agentId));

  const taskInput = {
    requestId: crypto.randomUUID(),
    records: [{ projectId: project.entityId, title: "Only allowed" }],
  };
  const created = await executeAgentTool(f.db, caller, "create_tasks", taskInput, context);
  expect("output" in created.result).toBe(true);

  let readerCalled = false;
  const reader: FileContentReader = {
    bytes: async () => {
      readerCalled = true;
      return new TextEncoder().encode("should not read");
    },
    preview: async () => {
      readerCalled = true;
      return null;
    },
  };

  const readError = await rejection(
    executeAgentTool(f.db, caller, "read_file", { file }, context, reader),
  );
  expect(readError).toBeInstanceOf(ValidationError);
  expect(readError.message).toBe("This goal has reached its automatic work limit.");
  expect(readerCalled).toBe(false);

  // Replaying an earlier committed request still succeeds even after the goal budget is exhausted.
  const replay = await executeAgentTool(f.db, caller, "create_tasks", taskInput, context);
  expect(replay.result).toEqual(created.result);
});

test("exhausted collaboration budget fails fast without running reader", async () => {
  const x = await hostFixture(f);
  const peer = await x.sibling("Editor");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Collab" });
  for (const agent of [x.agent, peer]) await x.alice.addAgent(channel.id, agent.agentId);
  const [stored] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "brief.txt",
      contentType: "text/plain",
      size: 5,
      objectKey: `objects/${crypto.randomUUID()}`,
      sha256: "c".repeat(64),
    })
    .returning();
  const rootMessage = await x.alice.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] Start`,
    undefined,
    undefined,
    [stored!.id],
  );
  const [rootClaim] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, rootClaim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  // Hand off to peer so peer gets collaborationRootTurnId = rootClaim.turn.id
  await executeAgentTool(
    f.db,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: `@[agent:${peer.actorId}] Check brief`,
    },
    { turnId: rootClaim!.turn.id, attempt: 1 },
  );
  // Exhaust the root agent's tool limit (1 tool call already charged by reply above).
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, tools: 1 } })
    .where(eq(userAgents.id, x.agent.agentId));

  const [peerClaim] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, peerClaim!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );

  let readerCalled = false;
  const reader: FileContentReader = {
    bytes: async () => {
      readerCalled = true;
      return new TextEncoder().encode("should not read");
    },
    preview: async () => {
      readerCalled = true;
      return null;
    },
  };
  const peerCaller = {
    organizationId: f.orgA,
    userId: "alice",
    actorEntityId: peer.actorId,
    installationId: peer.identity.installationId,
  };
  const error = await rejection(
    executeAgentTool(
      f.db,
      peerCaller,
      "read_file",
      {
        file: {
          type: "message_attachment",
          messageId: rootMessage.id,
          attachmentId: rootMessage.attachments[0]!.id,
        },
      },
      { turnId: peerClaim!.turn.id, attempt: 1 },
      reader,
    ),
  );
  expect(error).toBeInstanceOf(ConflictError);
  expect(error.message).toBe("This collaboration has reached its resource allowance.");
  expect(readerCalled).toBe(false);
});
