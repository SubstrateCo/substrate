import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { McpOutput, ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { maxPendingWakes } from "@substrate/contracts/agent-work";
import { parseRoutineApprovalPath } from "@substrate/contracts/agent-work/routine-links";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { agentHelpers } from "../../schema";
import { hostWork, ownerAgentWork } from "../../testing/agent-work";
import { setupDatabase } from "../../testing/database";
import { hostFixture } from "../../testing/host";
import { rejection } from "../../testing/rejection";
import { routineTurn } from "../../testing/turns";
import { executeAgentTool } from "./execution";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function liveAgent() {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const call = async <K extends ServerToolName>(
    tool: K,
    input: WorkspaceApiRequest["input"],
    turn: { turnId: string; attempt: number },
  ) => {
    const { result } = await executeAgentTool(f.db, caller, tool, input, turn);
    if ("pending" in result) throw new Error(`${tool} waits for approval`);
    // SAFETY: execution parses its payload with the output schema registered for K.
    return result.output as McpOutput<K>;
  };
  const next = async () => {
    const [claimed] = await x.claim();
    if (!claimed) throw new Error("Nothing to claim.");
    await host.start(claimed.turn.id, { attempt: 1, droppedItemIds: [] });
    return { claimed, context: { turnId: claimed.turn.id, attempt: 1 } };
  };
  await x.alice.sendMessage(x.dm.id, "Research this in the background");
  const main = await next();
  const start = (task = "Find the numbers", requestId: string = crypto.randomUUID()) =>
    call("start_helper", { requestId, task }, main.context);
  return { ...x, host, call, next, main, start };
}

test("a helper starts once per request ID, in its own session, with its task as the first item", async () => {
  const x = await liveAgent();
  const requestId = crypto.randomUUID();
  const started = await x.start("Find the numbers", requestId);
  expect(started.status).toBe("running");
  expect((await x.start("Find the numbers", requestId)).helperId).toBe(started.helperId);
  const helper = await x.next();
  expect(helper.claimed.session).toMatchObject({
    kind: "helper",
    helperId: started.helperId,
    parentSessionId: x.main.claimed.session.id,
  });
  expect(helper.claimed.turn.kind).toBe("unattended");
  expect(helper.claimed.items.map((item) => [item.source, item.body])).toEqual([
    ["helper_task", "Find the numbers"],
  ]);
  const listed = await x.call("list_helpers", {}, x.main.context);
  expect(listed.items.map((item) => [item.helperId, item.status])).toEqual([
    [started.helperId, "running"],
  ]);
});

test("at most two helpers run per agent, and helpers cannot start helpers", async () => {
  const x = await liveAgent();
  await x.start("One");
  await x.start("Two");
  const third = await rejection(x.start("Three"));
  expect(third).toBeInstanceOf(ValidationError);
  expect(third.message).toContain("At most 2 helpers");
  const helper = await x.next();
  expect(
    await rejection(
      x.call("start_helper", { requestId: crypto.randomUUID(), task: "Nested" }, helper.context),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("only a helper's turn finishes it; its report reaches the parent session as an item", async () => {
  const x = await liveAgent();
  const started = await x.start();
  expect(
    await rejection(x.call("finish_helper", { report: "Too early" }, x.main.context)),
  ).toBeInstanceOf(ValidationError);
  const helper = await x.next();
  expect(await x.call("finish_helper", { report: "42 units" }, helper.context)).toEqual({
    saved: true,
  });
  const [row] = await f.db.select().from(agentHelpers).where(eq(agentHelpers.id, started.helperId));
  expect(row).toMatchObject({ status: "finished", report: "42 units" });
  const result = (await x.items()).filter((item) => item.source === "helper_result");
  expect(result.map((item) => [item.sessionId, item.body, item.status])).toEqual([
    [x.main.claimed.session.id, "42 units", "pending"],
  ]);
});

test("a parent's message queues in the helper's session; stopping the helper stops its turn", async () => {
  const x = await liveAgent();
  const started = await x.start();
  const helper = await x.next();
  expect(
    await x.call(
      "message_helper",
      { helperId: started.helperId, text: "Also check March" },
      x.main.context,
    ),
  ).toEqual({ delivered: "queued" });
  const queued = (await x.items()).filter(
    (item) => item.sessionId === helper.claimed.session.id && item.status === "pending",
  );
  expect(queued.map((item) => [item.source, item.body])).toEqual([
    ["helper_task", "Also check March"],
  ]);
  expect(await x.call("stop_helper", { helperId: started.helperId }, x.main.context)).toEqual({
    helperId: started.helperId,
    status: "stopped",
  });
  expect(await x.turnRow(helper.context.turnId)).toMatchObject({
    status: "stopping",
    interruption: "stop",
  });
  expect((await x.itemRow(queued[0]!.id)).status).toBe("dropped");
  expect(
    await rejection(
      x.call("message_helper", { helperId: started.helperId, text: "More" }, x.main.context),
    ),
  ).toBeInstanceOf(ValidationError);
});

const finished = {
  attempt: 1,
  status: "completed" as const,
  outcome: "replied" as const,
  error: null,
  attentionReason: null,
  interruption: null,
  consumedItemIds: [],
  stillQueuedItemIds: [],
  usage: null,
};

test("a wake waits until its time, then starts a background turn in the session that set it", async () => {
  const x = await liveAgent();
  const requestId = crypto.randomUUID();
  const input = { requestId, afterMinutes: 120, note: "Check whether the invoice was paid." };
  const wake = await x.call("wake_me", input, x.main.context);
  const at = Date.parse(wake.at);
  expect(at - Date.now()).toBeGreaterThan(119 * 60_000);
  expect(at - Date.now()).toBeLessThanOrEqual(120 * 60_000);
  expect((await x.call("wake_me", input, x.main.context)).wakeId).toBe(wake.wakeId);
  expect((await x.call("list_wakes", {}, x.main.context)).items).toMatchObject([
    { wakeId: wake.wakeId, at: wake.at, note: input.note },
  ]);
  await x.host.finish(x.main.claimed.turn.id, finished);

  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.listStatus())[0]).toMatchObject({ state: "idle", queuedCount: 0 });
  expect(await x.claim()).toEqual([]);

  const [woken] = await x.claim({}, new Date(at + 1_000));
  expect(woken!.session.id).toBe(x.main.claimed.session.id);
  expect(woken!.turn.kind).toBe("unattended");
  expect(woken!.items.map((item) => [item.id, item.source, item.body])).toEqual([
    [wake.wakeId, "self_wake", input.note],
  ]);
});

test("a wake must be a minute to 30 days ahead, by exactly one of a delay and an instant", async () => {
  const x = await liveAgent();
  const wake = (input: { afterMinutes?: number; at?: string }) =>
    rejection(
      x.call(
        "wake_me",
        { requestId: crypto.randomUUID(), note: "Look again.", ...input },
        x.main.context,
      ),
    );
  for (const input of [
    {},
    { afterMinutes: 5, at: new Date(Date.now() + 300_000).toISOString() },
    { at: new Date(Date.now() + 10_000).toISOString() },
    { at: new Date(Date.now() + 31 * 86_400_000).toISOString() },
  ])
    expect(await wake(input)).toBeInstanceOf(ValidationError);
  expect((await x.call("list_wakes", {}, x.main.context)).items).toEqual([]);
});

test("at most ten wakes wait per agent, and a turn that a wake started sets one more", async () => {
  const x = await liveAgent();
  const set = (context: { turnId: string; attempt: number }, afterMinutes: number) =>
    x.call(
      "wake_me",
      { requestId: crypto.randomUUID(), afterMinutes, note: "Look again." },
      context,
    );
  const first = await set(x.main.context, 5);
  for (let index = 1; index < maxPendingWakes; index++) await set(x.main.context, 60 + index);
  const full = await rejection(set(x.main.context, 90));
  expect(full).toBeInstanceOf(ValidationError);
  expect(full.message).toContain("At most 10 wakes");
  await x.host.finish(x.main.claimed.turn.id, finished);

  // The wake that runs no longer waits, so its turn has room for the one wake it may set.
  const [woken] = await x.claim({}, new Date(Date.parse(first.at) + 1_000));
  await x.host.start(woken!.turn.id, { attempt: 1, droppedItemIds: [] });
  const context = { turnId: woken!.turn.id, attempt: 1 };
  const next = await set(context, 30);
  await x.call("cancel_wake", { wakeId: next.wakeId }, context);
  const chained = await rejection(set(context, 45));
  expect(chained).toBeInstanceOf(ValidationError);
  expect(chained.message).toContain("one more wake");
});

test("the agent and its owner cancel a waiting wake; another person cannot", async () => {
  const x = await liveAgent();
  const set = () =>
    x.call(
      "wake_me",
      { requestId: crypto.randomUUID(), afterMinutes: 30, note: "Look again." },
      x.main.context,
    );
  const own = await set();
  expect(await x.call("cancel_wake", { wakeId: own.wakeId }, x.main.context)).toEqual({
    cancelled: true,
  });
  expect(await x.itemRow(own.wakeId)).toMatchObject({
    status: "dropped",
    reason: "wake_cancelled",
  });
  expect(
    await rejection(x.call("cancel_wake", { wakeId: own.wakeId }, x.main.context)),
  ).toBeInstanceOf(ValidationError);

  const other = await set();
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await rejection(bob.cancelWake(other.wakeId))).toBeInstanceOf(AccessDeniedError);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.cancelWake(other.wakeId)).result.item).toMatchObject({ status: "dropped" });
  expect(await rejection(owner.cancelWake(other.wakeId))).toBeInstanceOf(ConflictError);
  expect(await rejection(owner.cancelWake(x.main.claimed.items[0]!.id))).toBeInstanceOf(
    ConflictError,
  );
});

test("routines change only in interactive turns, and the agent's routines wait for the owner", async () => {
  const x = await liveAgent();
  const created = await x.call(
    "create_routine",
    { name: "Digest", prompt: "Summarize.", cron: "0 9 * * 1-5", timezone: "UTC" },
    x.main.context,
  );
  expect(created).toMatchObject({
    approved: false,
    enabled: true,
    destination: { conversationId: x.dm.id, threadId: null },
  });
  expect(created.approval.status).toBe("pending");
  expect(parseRoutineApprovalPath(created.approval.url)).toMatchObject({
    agentId: x.main.claimed.turn.userAgentId,
    routineId: created.routineId,
    routineRevision: 1,
    settings: "routines",
  });
  expect((await x.call("list_routines", {}, x.main.context)).items).toEqual([created]);
  const updated = await x.call(
    "update_routine",
    { routineId: created.routineId, changes: { prompt: "Summarize decisions too." } },
    x.main.context,
  );
  expect(updated.approval).toMatchObject({ status: "pending", revision: 2 });
  expect(parseRoutineApprovalPath(updated.approval.url)).toMatchObject({
    routineId: created.routineId,
    routineRevision: 2,
  });
  const background = await x.turn(routineTurn({ conversationId: x.dm.id, threadId: null }));
  expect((await x.call("list_routines", {}, background)).items).toHaveLength(1);
  const refused = await rejection(
    x.call("delete_routine", { routineId: created.routineId }, background),
  );
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toContain("interactive turn");
  expect(await x.call("delete_routine", { routineId: created.routineId }, x.main.context)).toEqual({
    deleted: true,
  });
});

test("a background turn manages helpers without waiting for approval", async () => {
  const x = await liveAgent();
  const background = await x.turn(routineTurn({ conversationId: x.dm.id, threadId: null }));
  const started = await x.call(
    "start_helper",
    { requestId: crypto.randomUUID(), task: "Look it up" },
    background,
  );
  expect(started.status).toBe("running");
  expect(await x.call("stop_helper", { helperId: started.helperId }, background)).toMatchObject({
    status: "stopped",
  });
});

test("MCP routines create, preserve and clear ending limits without resetting runs", async () => {
  const x = await liveAgent();
  const expiresAt = new Date(Date.now() + 37 * 86_400_000).toISOString();
  const created = await x.call(
    "create_routine",
    {
      name: "Five digests",
      prompt: "Summarize.",
      cron: "0 9 * * *",
      timezone: "UTC",
      expiresAt,
      maxRuns: 5,
    },
    x.main.context,
  );
  expect(created).toMatchObject({ expiresAt, maxRuns: 5, runsStarted: 0, approved: false });
  const renamed = await x.call(
    "update_routine",
    {
      routineId: created.routineId,
      changes: { name: "Renamed" },
    },
    x.main.context,
  );
  expect(renamed).toMatchObject({ expiresAt, maxRuns: 5, runsStarted: 0 });
  const cleared = await x.call(
    "update_routine",
    {
      routineId: created.routineId,
      changes: { expiresAt: null, maxRuns: null },
    },
    x.main.context,
  );
  expect(cleared).toMatchObject({ expiresAt: null, maxRuns: null, runsStarted: 0 });
  expect((await x.call("list_routines", {}, x.main.context)).items).toEqual([cleared]);
});
