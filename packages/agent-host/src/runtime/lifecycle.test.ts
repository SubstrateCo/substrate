import { POLICY_VERSION } from "@substrate/contracts/agent-tools";
import { interruptionNote } from "@substrate/contracts/agent-work/control";
import type { HarnessCommand } from "@substrate/contracts/harness-runtime";

import { handoffDormantMs, handoffInstruction } from "./epochs.ts";
import {
  agentId,
  CodeError,
  deferred,
  organizationId,
  permissionRequest,
  runtimeFixture,
} from "./test-support.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let fixture: Awaited<ReturnType<typeof runtimeFixture>> | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

async function started(options: Parameters<typeof runtimeFixture>[0] = {}) {
  fixture = await runtimeFixture(options);
  await fixture.runtime.start();
  await fixture.settle();
  return fixture;
}

const opens = (f: Awaited<ReturnType<typeof started>>) =>
  f.commands.filter(
    (command): command is Extract<HarnessCommand, { type: "open" }> => command.type === "open",
  );

test.each([false, true])(
  "high context usage leaves compaction to ACP when compact command support is %s",
  async (compact) => {
    const f = await started({ capabilities: { compact } });
    const sent = await f.message();
    await f.emit(sent.turnId, {
      type: "usage.updated",
      usage: { contextUsed: 95, contextWindow: 100 },
    });
    await f.completeWithReply(sent.turnId);
    expect(f.commands.filter((command) => command.type === "compact")).toEqual([]);
    expect(f.hostCalls("submitEpoch")).toEqual([]);
    expect(await f.store.nativeSessions.get(organizationId, sent.sessionId)).toMatchObject({
      epoch: 0,
      rotation: null,
    });
    await f.message({ dmReplyTo: sent });
    expect(opens(f).at(-1)).toMatchObject({ epoch: 0, nativeSessionId: "native-1" });
  },
);

test("overlapping ACP compactions keep the session held until every ID finishes", async () => {
  const f = await started();
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  for (const compactionId of ["one", "two"])
    await f.nativeOutput(sent.sessionId, {
      type: "compaction",
      compactionId,
      status: "in_progress",
    });
  await f.nativeOutput(sent.sessionId, {
    type: "compaction",
    compactionId: "one",
    status: "completed",
  });
  await f.hint();
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [sent.sessionId] });
  await f.nativeOutput(sent.sessionId, {
    type: "compaction",
    compactionId: "two",
    status: "failed",
    error: "Provider unavailable.",
  });
  await f.hint();
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [] });
  expect(
    (await f.store.events.list(organizationId, sent.turnId))
      .filter((event) => event.kind === "note")
      .map((event) => event.data.text),
  ).toContain("Context compaction two: failed — Provider unavailable.");
});

test("a closed native session clears an unfinished compaction hold", async () => {
  const f = await started();
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  await f.nativeOutput(sent.sessionId, {
    type: "compaction",
    compactionId: "one",
    status: "in_progress",
  });
  await f.emit(sent.turnId, { type: "session.closed", reason: "worker_exited" });
  await f.hint();
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [] });
});

test("a session-scoped terminal update cannot overtake a turn-scoped compaction start", async () => {
  const f = await started();
  const sent = await f.message();
  await f.reply(sent.turnId);
  await Promise.all([
    f.emit(sent.turnId, { type: "compaction", compactionId: "one", status: "in_progress" }),
    f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } }),
    f.nativeOutput(sent.sessionId, {
      type: "compaction",
      compactionId: "one",
      status: "completed",
    }),
  ]);
  await f.hint();
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [] });
  expect(
    (await f.store.events.list(organizationId, sent.turnId))
      .filter((event) => event.kind === "note")
      .map((event) => event.data.text),
  ).toEqual(["Context compaction one: in_progress", "Context compaction one: completed"]);
});

test("missing context metrics do not replace the native session after two hundred turns", async () => {
  const f = await started();
  const sent = await f.message();
  for (let i = 0; i < 199; i++)
    await f.store.nativeSessions.countTurn(organizationId, sent.sessionId, f.now());
  await f.completeWithReply(sent.turnId);
  expect(f.hostCalls("submitEpoch")).toEqual([]);
  expect(await f.store.nativeSessions.get(organizationId, sent.sessionId)).toMatchObject({
    epoch: 0,
    epochTurns: 200,
    rotation: null,
  });
});

test.each(["completed", "failed", "cancelled"])(
  "ACP compaction between turns holds claims until %s, without rotating",
  async (status) => {
    const f = await started();
    const sent = await f.message();
    await f.completeWithReply(sent.turnId);
    await f.nativeOutput(sent.sessionId, {
      type: "compaction",
      compactionId: "compact-1",
      status: "in_progress",
    });
    await f.hint();
    expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({
      busySessionIds: [sent.sessionId],
    });
    await f.nativeOutput(sent.sessionId, { type: "compaction", compactionId: "compact-1", status });
    await f.hint();
    expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [] });
    expect(f.hostCalls("submitEpoch")).toEqual([]);
    const events = await f.store.events.list(organizationId, sent.turnId);
    expect(
      events.some((event) => event.kind === "note" && event.data.text.includes("in_progress")),
    ).toBe(true);
    expect(events.some((event) => event.kind === "note" && event.data.text.includes(status))).toBe(
      true,
    );
  },
);

test("the owner's stop interrupts the live turn, which ends as cancelled without a resume note", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  f.control.stop(turn.turnId);
  await f.hint();
  expect(f.commands.at(-1)).toMatchObject({
    type: "interrupt",
    turnId: turn.turnId,
    generation: turn.generation,
  });
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "interrupted" } });
  const finished = f.finished(turn.turnId);
  expect(finished).toMatchObject({ status: "cancelled", interruption: "stop" });
  expect(finished?.resume).toBeUndefined();
});

test("Send now interrupts the live turn, which ends as interrupted with its resume note", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  f.control.stop(turn.turnId, "owner");
  await f.hint();
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "interrupted" } });
  expect(f.finished(turn.turnId)).toMatchObject({
    status: "interrupted",
    interruption: "owner",
    resume: interruptionNote("owner"),
  });
});

test("a native turn already gone at interrupt finishes once without waiting for the deadline", async () => {
  const f = await started();
  const { turnId } = await f.message();
  f.hooks.command = (command) =>
    command.type === "interrupt" ? Promise.reject(new CodeError("no-live-turn")) : undefined;
  f.control.stop(turnId);
  await f.hint();
  expect(f.finished(turnId)).toMatchObject({ status: "cancelled", interruption: "stop" });
  expect(f.scheduled().timers).toBe(0);
  await f.advance(20_000);
  expect(f.hostCalls("finish").filter((call) => call.turnId === turnId)).toHaveLength(1);
});

test("a stop that the host never answers closes the native session after 20 s, as cancelled", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  f.hooks.command = (command) => (command.type === "interrupt" ? new Promise(() => {}) : undefined);
  f.control.stop(turn.turnId);
  await f.hint();
  await f.advance(19_000);
  expect(f.finished(turn.turnId)).toBeUndefined();
  await f.advance(1_000);
  expect(f.nativeSessions()).not.toContain(sent.sessionId);
  expect(f.finished(turn.turnId)).toMatchObject({ status: "cancelled" });
});

test("a stopped turn releases its deadline as soon as it completes", async () => {
  const f = await started();
  const sent = await f.message();
  f.control.stop(sent.turnId);
  await f.hint();
  expect(f.scheduled()).toEqual({ intervals: 1, timers: 1 });
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "interrupted" } });
  expect(f.finished(sent.turnId)).toMatchObject({ status: "cancelled", interruption: "stop" });
  expect(f.scheduled()).toEqual({ intervals: 1, timers: 0 });
  await f.advance(20_000);
  expect(f.hostCalls("finish").filter((call) => call.turnId === sent.turnId)).toHaveLength(1);
});

test("only the replacement attempt submits after recovery during native open", async () => {
  const f = await started();
  const gate = deferred<void>();
  f.hooks.command = (command, next) =>
    command.type === "open" ? gate.promise.then(next) : undefined;
  const { turnId } = await f.message();
  try {
    expect(
      await f.control.api.recover(organizationId, turnId, {
        attempt: 1,
        unfinishedTool: false,
      }),
    ).toEqual({ action: "continue" });
    await f.hint();
  } finally {
    gate.resolve();
  }
  await f.settle();
  await f.hint();
  expect(f.turns().map((command) => command.context.attempt)).toEqual([2]);
});

test("a stop while the session opens sends no turn and cancels it", async () => {
  const f = await started();
  const gate = deferred<void>();
  f.hooks.command = (command, next) =>
    command.type === "open" ? gate.promise.then(next) : undefined;
  const sent = await f.message();
  f.control.stop(sent.turnId);
  await f.hint();
  gate.resolve();
  await f.settle();
  expect(f.turns()).toEqual([]);
  expect(f.finished(sent.turnId)).toMatchObject({ status: "cancelled", interruption: "stop" });
});

test("a turn the owner stopped before it started ends without running", async () => {
  const f = await started();
  const sent = f.ownerItem();
  const queued = f.control.queueTurn({ session: sent.session, items: [sent.item] });
  const start = f.control.api.start.bind(f.control.api);
  f.control.api.start = async (...args) => {
    f.control.stop(queued.turn.id);
    return start(...args);
  };
  await f.hint();
  expect(f.turns()).toEqual([]);
  expect(f.finished(queued.turn.id)).toMatchObject({ status: "cancelled" });
});

test("when the worker exits after finished tools, the turn continues once as its next attempt", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, {
    type: "item.started",
    itemId: "i1",
    itemType: "mcp",
    title: "search",
  });
  await f.emit(turn.turnId, { type: "item.completed", itemId: "i1", status: "completed" });
  const native = opens(f)[0]!;
  await f.emit(turn.turnId, { type: "session.closed", reason: "worker_exited" });
  expect(f.hostCalls("recover").map((call) => call.body)).toEqual([
    { attempt: 1, unfinishedTool: false, unfinishedToolReplayable: true },
  ]);
  const continued = f.turns().at(-1)!;
  expect(continued).toMatchObject({ turnId: sent.turnId, generation: 2 });
  expect(continued.context).toMatchObject({ turnId: sent.turnId, attempt: 2 });
  expect(continued.input.text).toContain(`<resume turn="${sent.turnId}" previous_attempt="1">`);
  expect(continued.input.text).toContain("Finished: search");
  expect(opens(f).at(-1)).toMatchObject({
    mcpServers: [],
    requireResume: false,
    epoch: native.epoch,
  });
  expect((await f.runtime.turnRuns(sent.turnId)).map((run) => run.attempt)).toEqual([1, 2]);
});

test("a fresh owner retry keeps the workspace and memory access but rejects the stale attempt", async () => {
  const f = await started();
  const workspace = await mkdtemp(join(tmpdir(), "agent-retry-"));
  try {
    await f.store.workspaces.set(organizationId, agentId, workspace, 0);
    await f.store.mcpConnections.save(
      organizationId,
      { id: "files", name: "Files", transport: "stdio", command: "files-mcp" },
      5,
    );
    await f.store.mcpConnections.setAgent(organizationId, agentId, "files", true, 7);
    await f.store.memories.apply(
      organizationId,
      agentId,
      [{ op: "add", scope: { kind: "notes" }, text: "Comparison baseline" }],
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    const { turnId, sessionId } = await f.message();
    const request = {
      organizationId,
      agentId,
      sessionId,
      tool: "search_memory" as const,
      input: {},
      turn: { turnId, attempt: 1 },
    };
    await f.emit(turnId, { type: "session.closed", reason: "worker_exited" });
    expect(opens(f).at(-1)).toMatchObject({
      workspace,
      requireResume: false,
      mcpServers: [{ id: "files", command: "files-mcp", revision: 5 }],
    });
    expect(opens(f).at(-1)?.nativeSessionId).toBeUndefined();
    expect(f.turns().at(-1)?.context.localTools).toEqual(["search_memory", "remember", "forget"]);
    expect(await f.runtime.handleLocalTool(request)).toMatchObject({
      success: false,
      error: { code: "FORBIDDEN" },
    });
    expect(
      await f.runtime.handleLocalTool({ ...request, turn: { turnId, attempt: 2 } }),
    ).toMatchObject({ success: true, data: { entries: [{ text: "Comparison baseline" }] } });
    expect(
      await f.runtime.handleLocalTool({
        ...request,
        turn: { turnId, attempt: 2 },
        tool: "remember",
        input: { scope: { kind: "profile" }, text: "Do not persist this" },
      }),
    ).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("mixed-source recovery can search memory without gaining private owner context", async () => {
  const f = await started();
  await f.store.memories.apply(
    organizationId,
    agentId,
    [{ op: "add", scope: { kind: "notes" }, text: "Private owner context" }],
    { turnId: null, conversationId: null, threadId: null, private: true },
    f.now(),
  );
  const { session, item } = f.ownerItem();
  const event = f.control.item(
    session.id,
    {
      source: "subscription_event",
      subscriptionId: crypto.randomUUID(),
      activityIds: [],
      messageIds: [],
      more: 0,
    },
    "Activity",
  );
  const { turn } = f.control.queueTurn({ session, items: [item, event] });
  await f.hint();
  await f.emit(turn.id, { type: "session.closed", reason: "worker_exited" });
  expect(f.turnCommand(turn.id).context).toMatchObject({
    attempt: 2,
    localTools: ["search_memory", "remember", "forget"],
  });
  expect(
    await f.runtime.handleLocalTool({
      organizationId,
      agentId,
      sessionId: session.id,
      turn: { turnId: turn.id, attempt: 2 },
      tool: "search_memory",
      input: {},
    }),
  ).toMatchObject({ success: true, data: { entries: [] } });
});

test("a worker exit during a tool call reports the unfinished tool, and the turn needs the owner", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, {
    type: "item.started",
    itemId: "i1",
    itemType: "mcp",
    title: "write",
  });
  await f.emit(turn.turnId, { type: "session.closed", reason: "worker_exited" });
  expect(f.hostCalls("recover").at(-1)!.body).toEqual({
    attempt: 1,
    unfinishedTool: true,
    unfinishedToolReplayable: false,
  });
  expect(f.status(sent.turnId)).toBe("needs_attention");
  expect(f.turns()).toHaveLength(1);
});

test("a worker exit during a Substrate tool call continues, and the resume note names the call", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, {
    type: "item.started",
    itemId: "i1",
    itemType: "mcp",
    title: "Create task",
    hostTool: true,
  });
  await f.emit(turn.turnId, { type: "session.closed", reason: "worker_exited" });
  expect(f.hostCalls("recover").at(-1)!.body).toEqual({
    attempt: 1,
    unfinishedTool: true,
    unfinishedToolReplayable: true,
  });
  const continued = f.turns().at(-1)!;
  expect(continued.context).toMatchObject({ turnId: sent.turnId, attempt: 2 });
  expect(continued.input.text).toContain(
    "Not confirmed: Create task. Check whether it took effect before you run it again.",
  );
});

test("after an app restart, a turn that died with the app recovers with the local evidence", async () => {
  const f = await started();
  const sent = await f.message();
  await f.restart();
  expect(f.hostCalls("recover").map((call) => [call.turnId, call.body])).toEqual([
    [sent.turnId, { attempt: 1, unfinishedTool: false, unfinishedToolReplayable: true }],
  ]);
  const continued = f.turns().at(-1)!;
  expect(continued).toMatchObject({ turnId: sent.turnId, context: { attempt: 2 } });
  expect(opens(f).at(-1)).toMatchObject({
    requireResume: false,
    mcpServers: [],
  });
  expect(opens(f).at(-1)?.nativeSessionId).toBeUndefined();
});

test("after an app restart, blocking requests of the dead turn are closed as orphaned", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "n1",
    kind: "permission",
    payload: permissionRequest,
  });
  await f.restart();
  expect(f.closedRequests).toEqual(["orphaned"]);
});

test("configuration errors reach the owner before starting or retrying a turn", async () => {
  const f = await started();
  f.hooks.synchronize = async () => {
    throw Object.assign(new Error("private details"), { code: "invalid-config" });
  };
  const sent = await f.message();
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    attentionReason: "failed",
    error: expect.stringContaining("invalid-config"),
  });
  expect(f.hostCalls("retryLater")).toHaveLength(0);
  expect(opens(f)).toHaveLength(0);
});

test("a temporary worker outage during synchronization requeues the message", async () => {
  const f = await started();
  f.hooks.synchronize = async () => {
    throw new CodeError("worker-stopped");
  };
  const sent = await f.message();
  expect(f.control.turns.get(sent.turnId)!.items[0]!.status).toBe("pending");
  expect(f.hostCalls("retryLater").map((call) => call.body)).toEqual([
    { attempt: 1, delayMs: 5_000 },
  ]);
});

test("a file conflict on open points the owner to local diagnostics without retrying", async () => {
  const f = await started();
  f.hooks.command = (command) =>
    command.type === "open" ? Promise.reject(new CodeError("invalid-config")) : undefined;
  const sent = await f.message();
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    error: expect.stringContaining("acp.log"),
  });
  expect(f.hostCalls("retryLater")).toHaveLength(0);
});

test("an outage while loading messages retries later with backoff, without asking the owner", async () => {
  const f = await started();
  f.outage.sources = true;
  const sent = await f.message();
  expect(f.hostCalls("retryLater").map((call) => call.body)).toEqual([
    { attempt: 1, delayMs: 5_000 },
  ]);
  expect(f.status(sent.turnId)).toBe("cancelled");
  expect(f.control.turns.get(sent.turnId)!.items[0]!.status).toBe("pending");
  expect(f.turns()).toEqual([]);
});

test.each(["RATE_LIMITED", "SERVICE_UNAVAILABLE"])(
  "server admission %s waits for the cooldown instead of failing the turn",
  async (code) => {
    const f = await started();
    f.hooks.command = (command) =>
      command.type === "open"
        ? Promise.reject(Object.assign(new Error("Try later"), { code, retryAfterSeconds: 30 }))
        : undefined;
    const sent = await f.message();
    expect(f.hostCalls("retryLater").map((call) => call.body)).toEqual([
      { attempt: 1, delayMs: 30_000 },
    ]);
    expect(f.status(sent.turnId)).toBe("running");
    expect(f.finished(sent.turnId)).toBeUndefined();
    expect(f.turns()).toEqual([]);
  },
);

test("a harness that is not connected after the start keeps the turn and retries its start", async () => {
  const f = await started();
  let fail = true;
  f.hooks.command = (command) =>
    command.type === "open" && fail ? Promise.reject(new CodeError("not-connected")) : undefined;
  const sent = await f.message();
  expect(f.hostCalls("retryLater").map((call) => call.body)).toEqual([
    { attempt: 1, delayMs: 5_000 },
  ]);
  expect(f.status(sent.turnId)).toBe("running");
  expect(await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"])).toEqual([]);
  fail = false;
  await f.advance(5_000);
  expect(f.turns().map((turn) => turn.turnId)).toEqual([sent.turnId]);
});

test("a failure without a known code stops retrying after 6 backoffs and needs the owner", async () => {
  const f = await started();
  f.hooks.command = (command) =>
    command.type === "open" ? Promise.reject(new Error("unexpected")) : undefined;
  const sent = await f.message();
  for (let index = 0; index < 6; index++) await f.advance(5 * 60_000);
  expect(f.hostCalls("retryLater")).toHaveLength(6);
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    attentionReason: "failed",
  });
});

test("a typed native open lock survives error conversion and backs off before one submission", async () => {
  const f = await started();
  let locked = true;
  f.hooks.connect = async () => {
    if (locked)
      throw Object.assign(new Error("private native diagnostic"), {
        code: "native-database-locked",
      });
  };
  const sent = await f.message();
  expect(f.hostCalls("retryLater").map((call) => call.body)).toEqual([
    { attempt: 1, delayMs: 5_000 },
  ]);
  expect(f.turns()).toHaveLength(0);
  locked = false;
  await f.advance(4_999);
  expect(f.turns()).toHaveLength(0);
  await f.advance(1);
  expect(f.turns().map((turn) => turn.turnId)).toEqual([sent.turnId]);
});

test("persistent typed native open locks exhaust the startup budget without submitting", async () => {
  const f = await started();
  f.hooks.connect = async () => {
    throw Object.assign(new Error("private native diagnostic"), {
      code: "native-database-locked",
    });
  };
  const sent = await f.message();
  for (let index = 0; index < 6; index++) await f.advance(5 * 60_000);
  expect(f.hostCalls("retryLater")).toHaveLength(6);
  expect(f.turns()).toHaveLength(0);
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    attentionReason: "failed",
  });
  expect(f.finished(sent.turnId)?.error).toContain("database stayed locked");
  expect(f.finished(sent.turnId)?.error).not.toContain("private native diagnostic");
  await f.advance(5 * 60_000);
  expect(f.hostCalls("retryLater")).toHaveLength(6);
  expect(f.hostCalls("recover")).toHaveLength(0);
  expect(f.turns()).toHaveLength(0);
  expect(f.status(sent.turnId)).toBe("needs_attention");
});

test("generic native SQL open errors are definitive after error conversion", async () => {
  const f = await started();
  f.hooks.connect = async () => {
    throw Object.assign(new Error("Failed to execute statement"), { code: "native-request" });
  };
  const sent = await f.message();
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    error: expect.stringContaining("Error code: native-request."),
  });
  expect(f.hostCalls("retryLater")).toHaveLength(0);
  expect(f.turns()).toHaveLength(0);
});

test("a typed lock returned after submission never replays the prompt", async () => {
  const f = await started();
  f.hooks.command = (command, next) =>
    command.type === "turn"
      ? next().then(() => {
          throw new CodeError("native-database-locked");
        })
      : undefined;
  const sent = await f.message();
  expect(f.finished(sent.turnId)).toMatchObject({ status: "needs_attention" });
  await f.advance(5 * 60_000);
  expect(f.hostCalls("retryLater")).toHaveLength(0);
  expect(f.hostCalls("recover")).toHaveLength(0);
  expect(f.turns()).toHaveLength(1);
});

test("a missing native session restores visible thread history once in the recorded and submitted turn", async () => {
  const f = await started();
  const first = await f.message({ body: "Original question" });
  await f.completeWithReply(first.turnId);
  const thread = { conversationId: first.conversationId, threadId: first.messageId };
  f.threadReply({ ...thread, body: "Earlier reply" });
  const hidden = f.threadReply({ ...thread, body: "Revoked reply" });
  await f.advance(1_000);
  const second = await f.message({ dmReplyTo: first, body: "First follow-up" });
  await f.completeWithReply(second.turnId);
  f.revokeMessage(hidden);
  await f.advance(1_000);
  f.threadReply({ ...thread, body: "Latest reply" });
  f.hooks.command = (command, next) => {
    if (command.type !== "open") return;
    delete command.nativeSessionId;
    command.fresh = true;
    return next().then((ref) => {
      if (ref && "nativeSessionId" in ref) ref.disposition = "fallback";
      return ref;
    });
  };
  const sent = await f.message({ dmReplyTo: first, body: "Current request" });
  f.hooks.command = undefined;
  const text = f.turnCommand(sent.turnId).input.text;
  for (const body of [
    "Original question",
    "Earlier reply",
    "First follow-up",
    "Latest reply",
    "Current request",
  ])
    expect(text.split(`>${body}</item>`)).toHaveLength(2);
  expect(text).not.toContain("Revoked reply");
  const [run] = await f.store.turnRuns.forTurn(organizationId, sent.turnId);
  expect(run?.envelope).toBe(text);
  expect(f.hostCalls("start").filter((call) => call.turnId === sent.turnId)).toMatchObject([
    { body: { sourceMessages: [{ messageId: sent.messageId }] } },
  ]);
  await f.completeWithReply(sent.turnId);
  const next = await f.message({ dmReplyTo: first });
  expect(opens(f).at(-1)?.nativeSessionId).toBe("native-2");
  expect(f.turnCommand(next.turnId).input.text).not.toContain("Original question");
});

test("a native session that cannot resume needs the owner", async () => {
  const f = await started();
  f.hooks.command = (command) =>
    command.type === "open" ? Promise.reject(new CodeError("resume-failed")) : undefined;
  const sent = await f.message();
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    attentionReason: "resume_failed",
    error: expect.stringContaining("resume-failed"),
  });
  expect(
    await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"]),
  ).toMatchObject([{ attempt: 1, data: { status: "needs_attention", outcome: null } }]);
});

test("a failed terminal write leaves the original open failure visible", async () => {
  const f = await started();
  f.hooks.command = (command) =>
    command.type === "open" ? Promise.reject(new CodeError("resume-failed")) : undefined;
  f.store.events.append = async () => {
    throw new Error("disk full");
  };
  const sent = await f.message();
  expect(f.hostCalls("finish")).toHaveLength(1);
  expect(f.finished(sent.turnId)?.attentionReason).toBe("resume_failed");
  expect(f.logs).toContain(`Could not record the end of turn ${sent.turnId}, attempt 1.`);
});

test("a failed memory cursor write closes submitted work and ends the attempt once", async () => {
  const f = await started();
  f.store.nativeSessions.advanceMemoryCursor = async () => {
    throw new Error("disk full");
  };
  const sent = await f.message();
  await f.hint();
  expect(f.turns()).toHaveLength(1);
  expect(f.nativeSessions()).toEqual([]);
  expect(f.hostCalls("recover")).toEqual([]);
  expect(f.hostCalls("finish")).toHaveLength(1);
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "needs_attention",
    attentionReason: "failed",
    error: expect.stringContaining("The agent started"),
  });
  expect(
    await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"]),
  ).toMatchObject([{ attempt: 1, data: { status: "needs_attention" } }]);
});

test("a late cursor failure preserves an already completed turn", async () => {
  const f = await started();
  f.store.nativeSessions.advanceMemoryCursor = async () => {
    await f.completeWithReply(f.turns()[0]!.turnId);
    throw new Error("disk full");
  };
  const sent = await f.message();
  expect(f.hostCalls("finish")).toHaveLength(1);
  expect(f.finished(sent.turnId)?.status).toBe("completed");
  expect(
    await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"]),
  ).toMatchObject([{ attempt: 1, data: { status: "completed" } }]);
});

test("successful startup keeps native work live until completion and logs a failed terminal write", async () => {
  const f = await started();
  const sent = await f.message();
  expect(f.nativeSessions()).toEqual([sent.sessionId]);
  expect(await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"])).toEqual([]);
  const append = f.store.events.append;
  f.store.events.append = async (...args) => {
    if (args[2].some((event) => event.kind === "turn_finished")) throw new Error("disk full");
    return append(...args);
  };
  await f.completeWithReply(sent.turnId);
  expect(f.finished(sent.turnId)?.status).toBe("completed");
  expect(f.logs).toContain(`Could not record the end of turn ${sent.turnId}, attempt 1.`);
});

test.each([
  ["native-auth-required", "Sign in"],
  ["binary-not-found", "Install"],
  ["invalid-model", "Choose another model"],
  ["invalid-workspace", "Choose another folder"],
  ["process-exit", "Contact support"],
  ["session-conflict", "Contact support"],
] as const)("a startup failure preserves %s and its recovery action", async (code, action) => {
  const f = await started();
  f.hooks.command = (command) => {
    if (command.type !== "open") return;
    const error = new CodeError(code);
    error.message = "Private provider response with a secret";
    return Promise.reject(error);
  };
  const sent = await f.message();
  const finished = f.finished(sent.turnId);
  expect(finished).toMatchObject({ status: "needs_attention", attentionReason: "failed" });
  expect(finished!.error).toContain(code);
  expect(finished!.error).toContain(action);
  expect(finished!.error).not.toContain("Private provider response");
  expect(f.turns()).toEqual([]);
});

test("a started turn whose turn command fails transiently follows recovery", async () => {
  const f = await started();
  let failures = 1;
  f.hooks.command = (command, next) =>
    command.type === "turn" && failures-- > 0
      ? next().then(() => Promise.reject(new CodeError("not-connected")))
      : undefined;
  const sent = await f.message();
  expect(f.hostCalls("recover").map((call) => call.turnId)).toEqual([sent.turnId]);
  expect(f.turns().at(-1)).toMatchObject({ turnId: sent.turnId, context: { attempt: 2 } });
});

test("a reset by the owner opens a fresh native session in a new epoch", async () => {
  const f = await started();
  const sent = await f.message();
  const first = f.turns()[0]!;
  await f.completeWithReply(first.turnId);
  const fresh = opens(f)[0];
  expect(fresh).toMatchObject({ epoch: 0, requireResume: false });
  expect(fresh?.nativeSessionId).toBeUndefined();

  await f.message({ dmReplyTo: sent });
  const second = f.turns().at(-1)!;
  expect(opens(f).at(-1)).toMatchObject({ epoch: 0, nativeSessionId: "native-1" });
  await f.completeWithReply(second.turnId);

  f.control.reset(sent.sessionId);
  await f.message({ dmReplyTo: sent });
  const reset = opens(f).at(-1);
  expect(reset).toMatchObject({ epoch: 1, requireResume: false });
  expect(reset?.nativeSessionId).toBeUndefined();
  expect(await f.store.nativeSessions.get(organizationId, sent.sessionId)).toMatchObject({
    epoch: 1,
    resetGeneration: 1,
    nativeSessionId: "native-2",
  });
});

test("an explicit epoch handoff saves notes and the next epoch starts with them", async () => {
  const f = await started();
  const sent = await f.message();
  const first = f.turns()[0]!;
  await f.completeWithReply(first.turnId);
  await f.store.nativeSessions.requestRotation(organizationId, sent.sessionId, "policy", f.now());
  await f.control.api.submitEpoch(organizationId, {
    sessionId: sent.sessionId,
    fromEpoch: 0,
    body: handoffInstruction,
  });
  await f.hint();
  expect(f.turns()).toHaveLength(1);
  const waiting = await f.message({ dmReplyTo: sent });

  const handoff = f.turns().at(-1)!;
  expect(handoff).toMatchObject({ sessionId: sent.sessionId, mode: "unattended" });
  const saved = await f.runtime.handleLocalTool({
    tool: "save_handoff",
    organizationId,
    agentId,
    sessionId: sent.sessionId,
    turn: handoff.context,
    input: { objectives: "Finish the report.", openWork: "Charts", references: ["doc-1"] },
  });
  expect(saved.success).toBe(true);
  await f.emit(handoff.turnId, { type: "turn.completed", result: { status: "completed" } });
  await f.hint();
  const next = f.turns().at(-1)!;
  expect(next.turnId).toBe(waiting.turnId);
  expect(opens(f).at(-1)).toMatchObject({ epoch: 1 });
  expect(next.input.text).toContain("Objectives: Finish the report.");
  expect(next.input.text).toContain("References: doc-1");
});

test("a workspace rotation omits the workspace from the handoff and opens the new one in the next epoch", async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  const before = await mkdtemp(join(tmpdir(), "opencode", "agent-project-"));
  const after = await mkdtemp(join(tmpdir(), "opencode", "agent-project-"));
  try {
    const f = await started();
    await f.store.mcpConnections.save(
      organizationId,
      { id: "files", name: "Files", transport: "stdio", command: "files-mcp" },
      0,
    );
    await f.store.mcpConnections.setAgent(organizationId, agentId, "files", true, 0);
    await f.store.workspaces.set(organizationId, agentId, before, 0);
    const sent = await f.message();
    const first = f.turns()[0]!;
    expect(opens(f).at(-1)).toMatchObject({
      epoch: 0,
      workspace: before,
      mcpServers: [{ id: "files" }],
    });
    await f.completeWithReply(first.turnId);

    await f.store.workspaces.set(organizationId, agentId, after, 1);
    f.runtime.agentsChanged();
    await f.settle();
    expect(await f.store.nativeSessions.get(organizationId, sent.sessionId)).toMatchObject({
      rotation: "workspace",
      workspace: before,
    });
    await f.hint();
    expect(f.turns()).toHaveLength(1);
    await f.message({ dmReplyTo: sent });
    const handoff = f.turns().at(-1)!;
    expect(f.control.turns.get(handoff.turnId)!.turn.handoff).toBe(true);
    const handoffOpen = opens(f).at(-1)!;
    expect(handoffOpen).toMatchObject({ epoch: 0, mcpServers: [] });
    expect(handoffOpen.workspace).toBeUndefined();
    expect(handoffOpen.nativeSessionId).toBeUndefined();
    await f.emit(handoff.turnId, { type: "turn.completed", result: { status: "completed" } });

    await f.hint();
    expect(opens(f).at(-1)).toMatchObject({ epoch: 1, workspace: after });
  } finally {
    await rm(before, { recursive: true, force: true });
    await rm(after, { recursive: true, force: true });
  }
});

test("dormant sessions older than 24h rotate locally on app change without firing handoff turns", async () => {
  const f = await started();
  const dormant = await f.message();
  await f.completeWithReply(dormant.turnId);
  await f.advance(handoffDormantMs);
  const recent = await f.message();
  await f.completeWithReply(recent.turnId);

  f.apps.enabledApps = ["messages", "agents", "tasks"];
  await f.runtime.sync();
  await f.settle();

  // Work budget: only the active session gets a handoff turn; dormant rotates locally for 0 turns.
  expect(f.hostCalls("submitEpoch")).toHaveLength(1);
  expect(f.hostCalls("submitEpoch")[0]?.body).toMatchObject({ sessionId: recent.sessionId });
  expect(await f.store.nativeSessions.get(organizationId, dormant.sessionId)).toMatchObject({
    epoch: 1,
    nativeSessionId: null,
    rotation: null,
  });
});

test("app changes rotate the epoch without changing its frozen managed prefix", async () => {
  const f = await started();
  const sent = await f.message();
  const before = await f.store.nativeSessions.get(organizationId, sent.sessionId);
  expect(before?.prefix).toContain("Enabled workspace apps:");
  f.apps.enabledApps = ["messages", "agents", "tasks"];
  await f.runtime.sync();
  await f.settle();
  const after = await f.store.nativeSessions.get(organizationId, sent.sessionId);
  expect(after).toMatchObject({ prefix: before?.prefix, rotation: "policy" });
  expect(f.hostCalls("submitEpoch")).toHaveLength(1);
});

test("idle app changes and restarts start no handoff until new work arrives", async () => {
  const f = await started();
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  f.apps.enabledApps = ["messages", "agents", "tasks"];
  await f.runtime.sync();
  f.apps.enabledApps = ["messages", "agents", "tasks", "calendar"];
  await f.runtime.sync();
  await f.restart();
  await f.runtime.sync();
  // Work budget: settings changes and reconnects alone start zero additional model turns.
  expect(f.turns()).toHaveLength(1);
  expect(f.hostCalls("submitEpoch")).toHaveLength(1);
  expect(await f.store.nativeSessions.get(organizationId, sent.sessionId)).toMatchObject({
    epoch: 0,
    rotation: "policy",
  });

  const waiting = await f.message({ dmReplyTo: sent });
  const handoff = f.turns().at(-1)!;
  expect(f.control.turns.get(handoff.turnId)!.turn.handoff).toBe(true);
  await f.emit(handoff.turnId, { type: "turn.completed", result: { status: "completed" } });
  await f.hint();
  expect(f.turns().at(-1)!.turnId).toBe(waiting.turnId);
  expect(opens(f).at(-1)).toMatchObject({ epoch: 1 });
  expect(opens(f).at(-1)!.prefix).toContain(
    "Enabled workspace apps: messages, contacts, agents, files, interfaces, tasks, calendar.",
  );
});

test("waiting work cannot start between server handoff completion and local epoch rotation", async () => {
  const f = await started();
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  f.apps.enabledApps = ["messages", "agents", "tasks"];
  await f.runtime.sync();
  const waiting = await f.message({ dmReplyTo: sent });
  const handoff = f.turns().at(-1)!;
  const saved = await f.runtime.handleLocalTool({
    tool: "save_handoff",
    organizationId,
    agentId,
    sessionId: sent.sessionId,
    turn: handoff.context,
    input: { objectives: "Preserve this objective.", openWork: "", references: [] },
  });
  expect(saved.success).toBe(true);
  const entered = deferred<void>();
  const release = deferred<void>();
  const finish = f.control.api.finish.bind(f.control.api);
  f.control.api.finish = async (...args) => {
    const result = await finish(...args);
    entered.resolve();
    await release.promise;
    return result;
  };
  await f.emit(handoff.turnId, { type: "turn.completed", result: { status: "completed" } });
  await entered.promise;
  try {
    await f.runtime.sync();
    expect(f.turns()).toHaveLength(2);
    expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({
      busySessionIds: [sent.sessionId],
    });
  } finally {
    release.resolve();
    await f.settle();
  }
  await f.hint();
  expect(f.turns().at(-1)!.turnId).toBe(waiting.turnId);
  expect(opens(f).at(-1)).toMatchObject({ epoch: 1 });
  expect(f.turnCommand(waiting.turnId).input.text).toContain(
    "Objectives: Preserve this objective.",
  );
});

test("a failed handoff submission retries once after a desktop restart", async () => {
  const f = await started();
  const { sessionId } = await f.message();
  f.apps.enabledApps = ["messages", "agents", "tasks"];
  f.control.outage.host = true;
  f.runtime.agentsChanged();
  await f.settle();
  expect(f.hostCalls("submitEpoch")).toEqual([]);
  f.control.outage.host = false;
  await f.restart();
  await f.runtime.sync();
  expect(f.hostCalls("submitEpoch").map((call) => call.body)).toEqual([
    { sessionId, fromEpoch: 0, body: handoffInstruction },
  ]);
});

test("changing only the list of unavailable apps does not schedule a handoff", async () => {
  const f = await started();
  const { sessionId } = await f.message();
  const before = await f.store.nativeSessions.get(organizationId, sessionId);
  const prefix = before!.prefix!.replace("Workspace apps that are off: ", "$&retired, ");
  expect(prefix).toContain("Workspace apps that are off: retired, ");
  await f.store.nativeSessions.setPrefix(
    organizationId,
    sessionId,
    { prefix, policyVersion: POLICY_VERSION, workspace: null },
    f.now(),
  );
  await f.runtime.sync();
  expect(f.hostCalls("submitEpoch")).toEqual([]);
  expect(await f.store.nativeSessions.get(organizationId, sessionId)).toMatchObject({
    prefix,
    rotation: null,
  });
});

test("an enabled app the agent stops using rotates its epoch", async () => {
  const f = await started();
  f.apps.enabledApps = ["messages", "agents", "tasks"];
  const sent = await f.message();
  const before = await f.store.nativeSessions.get(organizationId, sent.sessionId);
  expect(before?.prefix).toContain(
    "Enabled workspace apps: messages, contacts, agents, files, interfaces, tasks",
  );
  f.catalog[0]!.disabledApps = ["tasks"];
  f.runtime.agentsChanged();
  await f.settle();
  const after = await f.store.nativeSessions.get(organizationId, sent.sessionId);
  expect(after).toMatchObject({ prefix: before?.prefix, rotation: "policy" });
  expect(f.hostCalls("submitEpoch")).toHaveLength(1);
});

test("an agent that goes without an app the organization has off keeps its epoch", async () => {
  const f = await started();
  const sent = await f.message();
  f.catalog[0]!.disabledApps = ["tasks"];
  f.runtime.agentsChanged();
  await f.settle();
  const after = await f.store.nativeSessions.get(organizationId, sent.sessionId);
  expect(after?.rotation).toBeNull();
  expect(f.hostCalls("submitEpoch")).toEqual([]);
});

test("a settings check reads each agent's sessions once, however many it has", async () => {
  const f = await started();
  const sent = await f.message();
  const { prefix } = (await f.store.nativeSessions.get(organizationId, sent.sessionId))!;
  const check = async () =>
    (
      await f.storeStatements(async () => {
        f.runtime.agentsChanged();
        await f.settle();
      })
    ).statements.length;
  const one = await check();
  for (let index = 0; index < 20; index++) {
    const sessionId = crypto.randomUUID();
    await f.store.nativeSessions.ensure(
      organizationId,
      { sessionId, userAgentId: agentId, harness: "codex" },
      f.now(),
    );
    await f.store.nativeSessions.setPrefix(
      organizationId,
      sessionId,
      { prefix: prefix!, policyVersion: POLICY_VERSION, workspace: null },
      f.now(),
    );
  }
  expect(await check()).toBe(one);
  expect(f.hostCalls("submitEpoch")).toEqual([]);
});

test("a reconnect sync invalidates the harness before the next turn", async () => {
  const f = await started();
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  const before = f.synchronizations.count;
  await f.runtime.sync({ agentsChanged: true });
  await f.message({ dmReplyTo: sent });
  expect(f.synchronizations.count).toBe(before + 1);
  expect(f.turns()).toHaveLength(2);
});

test("a settings change during a reconnect refresh still rotates the affected epoch", async () => {
  const f = await started();
  const sent = await f.message();
  const before = await f.store.nativeSessions.get(organizationId, sent.sessionId);
  const entered = deferred<void>();
  const release = deferred<void>();
  const read = f.store.nativeSessions.openForAgent;
  let reads = 0;
  f.store.nativeSessions.openForAgent = async (...args) => {
    const result = await read(...args);
    if (++reads === 1) {
      entered.resolve();
      await release.promise;
    }
    return result;
  };
  const reconnect = f.runtime.sync({ agentsChanged: true });
  try {
    await entered.promise;
    f.apps.enabledApps = ["messages", "agents", "tasks"];
    f.runtime.agentsChanged();
    await f.settle();
    expect(reads).toBe(2);
    expect(f.hostCalls("submitEpoch")).toHaveLength(1);
    expect(await f.store.nativeSessions.get(organizationId, sent.sessionId)).toMatchObject({
      prefix: before?.prefix,
      rotation: "policy",
    });
  } finally {
    release.resolve();
    await reconnect;
    f.store.nativeSessions.openForAgent = read;
  }
  expect(f.hostCalls("submitEpoch")).toHaveLength(1);
});

test("a turn the server no longer gives this desktop stops here without a report", async () => {
  const f = await started();
  const sent = await f.message();
  f.control.release(sent.turnId);
  await f.hint();
  expect(f.commands.some((command) => command.type === "interrupt")).toBe(true);
  expect(f.nativeSessions()).not.toContain(sent.sessionId);
  expect(f.hostCalls("finish")).toEqual([]);
  expect(f.hostCalls("recover")).toEqual([]);
  expect(f.runtime.liveTurnIds()).toEqual([]);
});

test("a released native session closes before its session starts replacement work", async () => {
  const f = await started();
  const sent = await f.message();
  f.control.release(sent.turnId);
  const next = f.ownerItem({ dmReplyTo: sent, body: "Replacement" });
  const queued = f.control.queueTurn({ session: next.session, items: [next.item] });
  const closing = deferred<void>();
  f.hooks.command = (command, run) =>
    command.type === "close" ? closing.promise.then(run) : undefined;
  const synced = f.runtime.sync();
  await f.settle();
  expect(f.turns().map((turn) => turn.turnId)).not.toContain(queued.turn.id);
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({
    busySessionIds: [sent.sessionId],
  });
  closing.resolve();
  await synced;
  await f.hint();
  expect(f.turns().map((turn) => turn.turnId)).toContain(queued.turn.id);
});

test("an organization switch ends live work as interrupted with its resume note", async () => {
  const f = await started();
  const sent = await f.message();
  await f.runtime.shutdown();
  expect(f.closedOrganizations).toEqual([organizationId]);
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "interrupted",
    interruption: "retire",
    resume: interruptionNote("retire"),
  });
});

test("shutdown waits for a settings refresh before the local store can close", async () => {
  const f = await started();
  await f.message();
  const entered = deferred<void>();
  const release = deferred<void>();
  const read = f.store.nativeSessions.openForAgent;
  f.store.nativeSessions.openForAgent = async (...args) => {
    entered.resolve();
    await release.promise;
    return read(...args);
  };
  f.runtime.agentsChanged();
  await entered.promise;
  let stopped = false;
  const shutdown = f.runtime.shutdown().then(() => {
    stopped = true;
  });
  try {
    await f.settle();
    expect(stopped).toBe(false);
  } finally {
    release.resolve();
    await shutdown;
    f.store.nativeSessions.openForAgent = read;
  }
  expect(f.closedOrganizations).toEqual([organizationId]);
});

async function holdAnswerDelivery() {
  const f = await started();
  const sent = await f.message();
  await f.emit(sent.turnId, {
    type: "request.opened",
    requestId: "permission-1",
    kind: "permission",
    payload: permissionRequest,
  });
  f.answer({
    requestId: "server-1",
    userAgentId: agentId,
    turnId: sent.turnId,
    nativeRequestId: "permission-1",
    response: { type: "approval", optionId: "allow" },
  });
  const entered = deferred<void>();
  const release = deferred<void>();
  f.hooks.command = (command, next) => {
    if (command.type !== "respond") return;
    entered.resolve();
    return release.promise.then(next);
  };
  await f.hint();
  await entered.promise;
  return { f, sent, release };
}

test("a sync during native delivery does not orphan the answer", async () => {
  const { f, sent, release } = await holdAnswerDelivery();
  const sync = f.runtime.sync();
  try {
    await f.settle();
    expect(f.closedRequests).toEqual([]);
  } finally {
    release.resolve();
    await sync;
  }
  expect(f.closedRequests).toEqual(["delivered"]);
  expect(f.commands.filter((command) => command.type === "respond")).toHaveLength(1);
  expect(f.status(sent.turnId)).toBe("running");
});

test("shutdown drains an answer delivery before closing its native session", async () => {
  const { f, sent, release } = await holdAnswerDelivery();
  let stopped = false;
  const shutdown = f.runtime.shutdown().then(() => {
    stopped = true;
  });
  try {
    await f.settle();
    expect(stopped).toBe(false);
    expect(f.closedOrganizations).toEqual([]);
  } finally {
    release.resolve();
    await shutdown;
  }
  expect(f.closedRequests).toEqual(["delivered"]);
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "interrupted",
    interruption: "retire",
  });
  const events = await f.runtime.turnEvents(sent.turnId);
  expect(events.filter((event) => event.kind === "request_resolved")).toHaveLength(1);
});

test("shutdown waits for a pending turn start to report its retirement", async () => {
  const f = await started();
  const entered = deferred<void>();
  const release = deferred<void>();
  f.hooks.sources = () => {
    entered.resolve();
    return release.promise;
  };
  const sent = await f.message();
  await entered.promise;
  let stopped = false;
  const shutdown = f.runtime.shutdown().then(() => {
    stopped = true;
  });
  try {
    await f.settle();
    expect(stopped).toBe(false);
  } finally {
    release.resolve();
    await shutdown;
    await f.settle();
  }
  expect(f.turns()).toEqual([]);
  expect(f.finished(sent.turnId)).toMatchObject({
    status: "interrupted",
    interruption: "retire",
  });
});

test("overlapping shutdowns close native sessions and finish each turn once", async () => {
  const f = await started();
  const sent = await f.message();
  await Promise.all([f.runtime.shutdown(), f.runtime.shutdown()]);
  expect(f.closedOrganizations).toEqual([organizationId]);
  expect(f.hostCalls("finish").filter((call) => call.turnId === sent.turnId)).toHaveLength(1);
  expect(f.finished(sent.turnId)).toMatchObject({ interruption: "retire" });
});

test("shutdown flushes held turn ends without claiming more work", async () => {
  const f = await started();
  const sent = await f.message();
  f.control.outage.host = true;
  await f.completeWithReply(sent.turnId);
  expect(f.status(sent.turnId)).toBe("running");
  f.control.outage.host = false;
  const reconciles = f.hostCalls("reconcile").length;
  await f.runtime.shutdown();
  expect(f.finished(sent.turnId)).toMatchObject({ status: "completed" });
  expect(f.hostCalls("reconcile")).toHaveLength(reconciles);
});

test("shutdown waits for a turn end already being reported after it left the live set", async () => {
  const f = await started();
  const sent = await f.message();
  const entered = deferred<void>();
  const release = deferred<void>();
  const finish = f.control.api.finish.bind(f.control.api);
  f.control.api.finish = async (...args) => {
    entered.resolve();
    await release.promise;
    return finish(...args);
  };
  await f.completeWithReply(sent.turnId);
  await entered.promise;
  expect(f.runtime.liveTurnIds()).toEqual([]);
  let stopped = false;
  const shutdown = f.runtime.shutdown().then(() => {
    stopped = true;
  });
  try {
    await f.settle();
    expect(stopped).toBe(false);
  } finally {
    release.resolve();
    await shutdown;
  }
  expect(f.finished(sent.turnId)).toMatchObject({ status: "completed" });
  const events = await f.runtime.turnEvents(sent.turnId);
  expect(events.filter((event) => event.kind === "turn_finished")).toHaveLength(1);
});

test("shutdown preserves queued transcript events before recording the turn's end", async () => {
  const f = await started();
  const sent = await f.message();
  const entered = deferred<void>();
  const release = deferred<void>();
  const append = f.store.events.append;
  f.store.events.append = async (...args) => {
    if (args[1].turnId === sent.turnId && args[2].some((event) => event.kind === "tool_started")) {
      entered.resolve();
      await release.promise;
    }
    return append(...args);
  };
  await f.emit(sent.turnId, {
    type: "item.started",
    itemId: "tool-1",
    itemType: "mcp",
    title: "Read record",
  });
  await entered.promise;
  await f.emit(sent.turnId, { type: "item.completed", itemId: "tool-1", status: "completed" });
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  let stopped = false;
  const shutdown = f.runtime.shutdown().then(() => {
    stopped = true;
  });
  try {
    await f.settle();
    expect(stopped).toBe(false);
    expect(f.finished(sent.turnId)).toBeUndefined();
    expect((await f.runtime.turnEvents(sent.turnId)).map((event) => event.kind)).toEqual([
      "turn_started",
    ]);
  } finally {
    release.resolve();
    await shutdown;
    f.store.events.append = append;
  }
  expect((await f.runtime.turnEvents(sent.turnId)).map((event) => event.kind)).toEqual([
    "turn_started",
    "tool_started",
    "tool_completed",
    "turn_finished",
  ]);
  expect(f.finished(sent.turnId)).toMatchObject({ status: "interrupted", interruption: "retire" });
});

test("shutdown drains a standalone reflection check without another reconciliation", async () => {
  const f = await started();
  f.realtime.live = true;
  const entered = deferred<void>();
  const release = deferred<void>();
  const purge = f.store.memories.purgeExpired;
  f.store.memories.purgeExpired = async (...args) => {
    entered.resolve();
    await release.promise;
    return purge(...args);
  };
  await f.advance(60_000);
  const reconciles = f.hostCalls("reconcile").length;
  await f.tick();
  await entered.promise;
  let stopped = false;
  const shutdown = f.runtime.shutdown().then(() => {
    stopped = true;
  });
  try {
    await f.settle();
    expect(stopped).toBe(false);
  } finally {
    release.resolve();
    await shutdown;
    f.store.memories.purgeExpired = purge;
  }
  expect(f.hostCalls("reconcile")).toHaveLength(reconciles);
});

test("shutdown releases a pending interrupt receipt when the native turn closes", async () => {
  const f = await started();
  const sent = await f.message();
  const receipt = deferred<void>();
  f.hooks.command = (command) =>
    command.type === "interrupt" ? receipt.promise.then(() => ({})) : undefined;
  f.control.stop(sent.turnId);
  await f.hint();
  await f.runtime.shutdown();
  receipt.reject(new Error("late interrupt failure"));
  await f.settle();
  expect(f.closedOrganizations).toEqual([organizationId]);
  expect(f.finished(sent.turnId)).toMatchObject({ status: "cancelled", interruption: "stop" });
  expect(f.hostCalls("finish").filter((call) => call.turnId === sent.turnId)).toHaveLength(1);
});

test("concurrent starts share one runtime interval", async () => {
  fixture = await runtimeFixture();
  const f = fixture;
  await Promise.all([f.runtime.start(), f.runtime.start()]);
  expect(f.scheduled()).toEqual({ intervals: 1, timers: 0 });
  expect(f.requestPosts.filter((post) => post.method === "register")).toHaveLength(1);
  await f.runtime.shutdown();
  expect(f.scheduled()).toEqual({ intervals: 0, timers: 0 });
});

test("shutdown cancels due, hint and report timers and refuses later wake-ups", async () => {
  const f = await started();
  const sent = await f.message();
  await f.emit(sent.turnId, {
    type: "item.started",
    itemId: "tool-1",
    itemType: "mcp",
    title: "Read file",
  });
  f.control.queue.nextAvailableAt = new Date(f.now() + 60_000).toISOString();
  await f.runtime.sync();
  f.runtime.hint();
  expect(f.scheduled()).toEqual({ intervals: 1, timers: 3 });
  await f.runtime.shutdown();
  expect(f.scheduled()).toEqual({ intervals: 0, timers: 0 });
  const reconciles = f.hostCalls("reconcile").length;
  const requests = f.requestPosts.length;
  f.runtime.hint();
  f.runtime.agentsChanged();
  await f.runtime.start();
  await f.runtime.sync();
  await f.advance(5 * 60_000);
  await f.tick();
  expect(f.hostCalls("reconcile")).toHaveLength(reconciles);
  expect(f.requestPosts).toHaveLength(requests);
  expect(f.scheduled()).toEqual({ intervals: 0, timers: 0 });
});

test("shutdown does not leave a retry timer from a late startup failure", async () => {
  const f = await started();
  const release = deferred<void>();
  f.hooks.sources = () => release.promise;
  await f.message();
  const shutdown = f.runtime.shutdown();
  release.reject(new TypeError("fetch failed"));
  await shutdown;
  expect(f.hostCalls("retryLater").map((call) => call.body)).toEqual([
    { attempt: 1, delayMs: 5_000 },
  ]);
  expect(f.scheduled()).toEqual({ intervals: 0, timers: 0 });
});

test("an unavailable transport cannot claim or start queued work at startup", async () => {
  let available = false;
  const f = await started({ transportAvailable: () => available });
  const sent = await f.message();
  expect(f.hostCalls("reconcile")).toEqual([]);
  expect(f.turns()).toEqual([]);
  available = true;
  await f.runtime.start();
  await f.settle();
  expect(f.turns().map((turn) => turn.turnId)).toContain(sent.turnId);
});

test("compatibility suspension closes native work and retains evidence for server recovery", async () => {
  let available = true;
  const f = await started({ transportAvailable: () => available });
  const sent = await f.message();
  available = false;
  f.control.outage.host = true;
  const commands = f.turns().length;
  const claims = f.hostCalls("reconcile").length;
  await f.runtime.sync();
  expect(f.hostCalls("reconcile")).toHaveLength(claims);
  await f.runtime.shutdown();
  expect(f.closedOrganizations).toEqual([organizationId]);
  expect(f.runtime.liveTurnIds()).toEqual([]);
  expect(f.nativeSessions()).not.toContain(sent.sessionId);
  expect(f.turns()).toHaveLength(commands);
  const events = await f.runtime.turnEvents(sent.turnId);
  expect(events.some((event) => event.kind === "turn_finished")).toBe(false);
  f.control.outage.host = false;
  available = true;
  await f.restart();
  expect(f.hostCalls("recover").some((call) => call.turnId === sent.turnId)).toBe(true);
});

test("shutdown records stop intent before a pending reconcile and prevents an unsent-answer nudge", async () => {
  let available = true;
  const f = await started({ transportAvailable: () => available });
  const sent = await f.message();
  await f.emit(sent.turnId, { type: "text", text: "An unsent answer." });
  const entered = deferred<void>();
  const release = deferred<void>();
  const reconcile = f.control.api.reconcile.bind(f.control.api);
  f.control.api.reconcile = async (...args) => {
    entered.resolve();
    await release.promise;
    return reconcile(...args);
  };
  const cycle = f.runtime.sync();
  await entered.promise;
  const turns = f.turns().length;
  available = false;
  const shutdown = f.runtime.shutdown();
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.turns()).toHaveLength(turns);
  expect(f.finished(sent.turnId)).toMatchObject({ status: "interrupted", interruption: "retire" });
  release.resolve();
  await Promise.all([cycle, shutdown]);
});

test("a steer waiting for source data cannot reach the native session after transport suspension", async () => {
  let available = true;
  const f = await started({ transportAvailable: () => available, capabilities: { steer: true } });
  const sent = await f.message();
  const next = f.ownerItem({ dmReplyTo: sent, body: "Please add this." });
  f.control.waiting.push(next.item);
  const entered = deferred<void>();
  const release = deferred<void>();
  f.hooks.sources = () => {
    entered.resolve();
    return release.promise;
  };
  const cycle = f.runtime.sync();
  await entered.promise;
  const steers = f.commands.filter((command) => command.type === "steer").length;
  available = false;
  release.resolve();
  await cycle;
  expect(f.commands.filter((command) => command.type === "steer")).toHaveLength(steers);
  expect(f.control.waiting.map((item) => item.id)).toContain(next.item.id);
  await f.runtime.shutdown();
});

test("a turn end that the server cannot take during an outage is sent again", async () => {
  const f = await started();
  const sent = await f.message();
  f.control.outage.host = true;
  await f.completeWithReply(sent.turnId);
  expect(f.status(sent.turnId)).toBe("running");
  f.control.outage.host = false;
  await f.tick();
  expect(f.finished(sent.turnId)).toMatchObject({ status: "completed" });
  await f.tick();
  expect(f.hostCalls("finish")).toHaveLength(1);
});

test("automatic compaction crossing a turn boundary holds its session until ACP reports completion", async () => {
  const f = await started({ capabilities: { compact: true } });
  const sent = await f.message();
  await f.emit(sent.turnId, {
    type: "compaction",
    compactionId: "compact-1",
    status: "in_progress",
  });
  await f.emit(sent.turnId, {
    type: "usage.updated",
    usage: { contextUsed: 90, contextWindow: 100 },
  });
  await f.completeWithReply(sent.turnId);
  await f.hint();
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [sent.sessionId] });
  await f.nativeOutput(sent.sessionId, {
    type: "compaction",
    compactionId: "compact-1",
    status: "completed",
  });
  await f.hint();
  expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({ busySessionIds: [] });
});

test("transport suspension before harness turn execution does not leave a zombie live turn", async () => {
  let available = true;
  const f = await started({ transportAvailable: () => available });
  const entered = deferred<void>();
  const release = deferred<void>();
  f.hooks.sources = () => {
    entered.resolve();
    return release.promise;
  };
  const pending = f.message();
  await entered.promise;
  available = false;
  release.resolve();
  await pending;
  expect(f.turns()).toHaveLength(0);

  available = true;
  f.hooks.sources = undefined;
  await f.runtime.sync();
  await f.settle();
  expect(f.turns()).toHaveLength(1);
});

test("a stop interruption upgrades an in-flight owner interruption on a live turn", async () => {
  const f = await started();
  const sent = await f.message();
  const entered = deferred<void>();
  const release = deferred<void>();
  f.hooks.command = (command, next) => {
    if (command.type !== "interrupt") return;
    entered.resolve();
    return release.promise.then(next);
  };
  f.control.turns.get(sent.turnId)!.turn.status = "stopping";
  f.control.turns.get(sent.turnId)!.turn.interruption = "owner";
  await f.hint();
  await entered.promise;

  f.control.turns.get(sent.turnId)!.turn.interruption = "stop";
  await f.hint();
  release.resolve();
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "interrupted" } });
  expect(f.finished(sent.turnId)).toMatchObject({ status: "cancelled", interruption: "stop" });
});

test("an answer delivered before openRequest returns closes the request as delivered without cancelling it", async () => {
  const f = await started();
  const sent = await f.message();
  const entered = deferred<void>();
  const release = deferred<{ id: string; status: "pending" }>();
  f.hooks.openRequest = () => {
    entered.resolve();
    return release.promise;
  };
  const opening = f.emit(sent.turnId, {
    type: "request.opened",
    requestId: "permission-race",
    kind: "permission",
    payload: permissionRequest,
  });
  await entered.promise;
  f.answer({
    requestId: "server-race-1",
    userAgentId: agentId,
    turnId: sent.turnId,
    nativeRequestId: "permission-race",
    response: { type: "approval", optionId: "allow" },
  });
  await f.hint();
  release.resolve({ id: "server-race-1", status: "pending" });
  await opening;
  expect(
    f.requestPosts.filter((post) => post.method === "closeRequest").map((post) => post.body),
  ).toEqual([{ requestId: "server-race-1", status: "delivered" }]);
});
