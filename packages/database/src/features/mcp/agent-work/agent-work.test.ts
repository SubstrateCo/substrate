import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { McpOutput, ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { maxPendingWakes } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { agentRoutines } from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { executeAgentTool, unexpectedFileReader } from "../../../testing/agent-work/tool-execution";
import { routineTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { executeOwnerInstruction } from "../execution/execution";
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
    const { result } =
      tool === "create_routine" || tool === "update_routine" || tool === "delete_routine"
        ? await executeOwnerInstruction(
            f.db,
            x.owner,
            caller,
            tool,
            input,
            turn,
            unexpectedFileReader,
          )
        : await executeAgentTool(f.db, caller, tool, input, turn);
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
  return { ...x, host, call, next, main };
}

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
  expect(
    (await x.call("list_scheduled_work", { kind: "wake" }, x.main.context)).wakes,
  ).toMatchObject([{ wakeId: wake.wakeId, at: wake.at, note: input.note }]);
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
  expect((await x.call("list_scheduled_work", { kind: "wake" }, x.main.context)).wakes).toEqual([]);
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
  expect((await rejection(set(context, 5))).message).toContain("twice as far apart");
  const next = await set(context, 30);
  await x.call("cancel_wake", { wakeId: next.wakeId }, context);
  const chained = await rejection(set(context, 45));
  expect(chained).toBeInstanceOf(ValidationError);
  expect(chained.message).toContain("one more wake");
});

test("a follow-up wake cannot restart the timer chain", async () => {
  const x = await liveAgent();
  let id = x.main.claimed.turn.id;
  const schedule = (afterMinutes = 5) =>
    x.call(
      "wake_me",
      { requestId: crypto.randomUUID(), afterMinutes, note: "Check progress." },
      { turnId: id, attempt: 1 },
    );
  for (let i = 0; i < 2; i++) {
    const wake = await schedule(i === 0 ? 5 : 15);
    await x.host.finish(id, finished);
    const [next] = await x.claim({}, new Date(Date.parse(wake.at) + 1000));
    id = next!.turn.id;
    await x.host.start(id, { attempt: 1, droppedItemIds: [] });
  }
  expect((await rejection(schedule())).message).toContain("follow-up has already run");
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

test("scheduled work lists the requested kinds and keeps waiting wakes in time order", async () => {
  const x = await liveAgent();
  expect(await x.call("list_scheduled_work", {}, x.main.context)).toEqual({
    routines: [],
    wakes: [],
  });
  const routine = await x.call(
    "create_routine",
    { name: "Digest", prompt: "Summarize.", cron: "0 9 * * 1-5", timezone: "UTC" },
    x.main.context,
  );
  const wake = (afterMinutes: number) =>
    x.call(
      "wake_me",
      { requestId: crypto.randomUUID(), afterMinutes, note: "Check progress." },
      x.main.context,
    );
  const later = await wake(60);
  const sooner = await wake(30);
  const cancelled = await wake(15);
  await x.call("cancel_wake", { wakeId: cancelled.wakeId }, x.main.context);

  expect(await x.call("list_scheduled_work", { kind: "routine" }, x.main.context)).toEqual({
    routines: [routine],
  });
  const wakes = await x.call("list_scheduled_work", { kind: "wake" }, x.main.context);
  expect(wakes.routines).toBeUndefined();
  expect(wakes.wakes).toMatchObject([sooner, later]);
  expect(await x.call("list_scheduled_work", {}, x.main.context)).toEqual({
    routines: [routine],
    wakes: wakes.wakes,
  });
  expect(await x.call("list_scheduled_work", { kind: "all" }, x.main.context)).toEqual({
    routines: [routine],
    wakes: wakes.wakes,
  });
});

test("background turns create and revise authorized routines without another approval", async () => {
  const x = await liveAgent();
  const created = await x.call(
    "create_routine",
    { name: "Digest", prompt: "Summarize.", cron: "0 9 * * 1-5", timezone: "UTC" },
    x.main.context,
  );
  expect(created).toMatchObject({
    approved: true,
    enabled: true,
    destination: { conversationId: x.dm.id, threadId: null },
  });
  expect(created.approval).toEqual({ status: "approved", revision: 1 });
  expect(
    (await x.call("list_scheduled_work", { kind: "routine" }, x.main.context)).routines,
  ).toEqual([created]);
  const updated = await x.call(
    "update_routine",
    { routineId: created.routineId, changes: { prompt: "Summarize decisions too." } },
    x.main.context,
  );
  expect(updated.approval).toMatchObject({ status: "approved", revision: 2 });
  const background = await x.turn({
    ...routineTurn({ conversationId: x.dm.id, threadId: null }),
  });
  expect(
    (await x.call("list_scheduled_work", { kind: "routine" }, background)).routines,
  ).toContainEqual(updated);
  const revised = await x.call(
    "update_routine",
    { routineId: created.routineId, changes: { prompt: "Include open questions." } },
    background,
  );
  expect(revised.approval).toMatchObject({ status: "approved", revision: 3 });
  const another = await x.call(
    "create_routine",
    { name: "Review", prompt: "Review progress.", cron: "0 10 * * *", timezone: "UTC" },
    background,
  );
  expect(another).toMatchObject({ approved: true, approval: { status: "approved", revision: 1 } });
  expect(await x.call("delete_routine", { routineId: created.routineId }, background)).toEqual({
    deleted: true,
  });
});

test("a background turn can cancel its agent's wake from another session", async () => {
  const x = await liveAgent();
  const wake = await x.call(
    "wake_me",
    { requestId: crypto.randomUUID(), afterMinutes: 30, note: "Check again." },
    x.main.context,
  );
  const background = await x.turn(routineTurn({ conversationId: x.dm.id, threadId: null }));
  expect(await x.call("cancel_wake", { wakeId: wake.wakeId }, background)).toEqual({
    cancelled: true,
  });
  expect(await x.itemRow(wake.wakeId)).toMatchObject({
    status: "dropped",
    reason: "wake_cancelled",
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
  expect(created).toMatchObject({ expiresAt, maxRuns: 5, runsStarted: 0, approved: true });
  await f.db
    .update(agentRoutines)
    .set({ runsStarted: 2 })
    .where(eq(agentRoutines.id, created.routineId));
  expect(
    (await x.call("list_scheduled_work", { kind: "routine" }, x.main.context)).routines,
  ).toEqual([{ ...created, runsStarted: 2 }]);
  const renamed = await x.call(
    "update_routine",
    {
      routineId: created.routineId,
      changes: { name: "Renamed" },
    },
    x.main.context,
  );
  expect(renamed).toMatchObject({ expiresAt, maxRuns: 5, runsStarted: 2 });
  const cleared = await x.call(
    "update_routine",
    {
      routineId: created.routineId,
      changes: { expiresAt: null, maxRuns: null },
    },
    x.main.context,
  );
  expect(cleared).toMatchObject({ expiresAt: null, maxRuns: null, runsStarted: 2 });
  expect(
    (await x.call("list_scheduled_work", { kind: "routine" }, x.main.context)).routines,
  ).toEqual([cleared]);
});
