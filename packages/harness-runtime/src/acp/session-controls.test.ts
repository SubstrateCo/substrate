import { open } from "./adapter-test-support.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { z } from "zod";

const input = { inputIds: ["a"], text: "go", submissionId: "attempt:1" };
const interactive = { mode: "interactive" as const };

test("a retried v2 steer generates one consumption event and a retried prompt no extra answer", async () => {
  const f = await open({
    protocolVersions: [2],
    defaultTurn: [{ waitForRelease: true }, { text: "answer" }],
  });
  try {
    const first = f.adapter.turn(input, interactive);
    await f.agent.until((record) => record.waits.includes("waitForRelease"));
    const steer = { inputId: "b", text: "follow up", submissionId: "attempt:1:b" };
    await f.adapter.steer!(steer);
    await f.adapter.steer!(steer);
    f.agent.release();
    expect(await first).toMatchObject({ status: "completed", consumedInputIds: ["a", "b"] });
    expect(await f.adapter.turn(input, interactive)).toMatchObject({ status: "completed" });
    expect(f.events.filter(({ body }) => body.type === "input.consumed")).toHaveLength(1);
    expect(f.events.filter(({ body }) => body.type === "text")).toEqual([
      { scope: "turn", body: { type: "text", text: "answer" } },
    ]);
    expect(f.agent.record.steers).toEqual(["follow up"]);
  } finally {
    await f.adapter.disconnect();
  }
});

test.each([1, 2])(
  "v%i takes one recovery snapshot without completing the next turn",
  async (version) => {
    const f = await open(
      {
        protocolVersions: [version],
        agentCapabilities: { sessionCapabilities: { status: {}, resume: {} } },
        v2: {
          capabilities: { session: { status: {} } },
          sessionStatus: { status: "open", state: { state: "idle", stopReason: "cancelled" } },
        },
        defaultTurn: [{ text: "new work" }],
      },
      { resumeId: "existing" },
    );
    try {
      expect(f.calls("session/status")).toEqual([{ sessionId: "existing" }]);
      expect(await f.adapter.turn(input, interactive)).toMatchObject({ status: "completed" });
      expect(f.events).toContainEqual({ body: { type: "text", text: "new work" }, scope: "turn" });
      expect(f.calls("session/status")).toHaveLength(1);
      const observed = await f.adapter.inspect!();
      expect(observed.recoveryStatus).toEqual(
        version === 1
          ? { status: "saved" }
          : { status: "open", state: { state: "idle", stopReason: "cancelled" } },
      );
      expect(observed.status).toEqual(observed.recoveryStatus);
      expect(f.calls("session/status")).toHaveLength(2);
      if (version === 1) expect(f.calls("session/prompt")[0]).not.toHaveProperty("idempotencyKey");
    } finally {
      await f.adapter.disconnect();
    }
  },
);

test("explicit v2 replay rebuilds cursor state without replaying answers or accepting changed anchors", async () => {
  const anchor = { type: "user_message" as const, messageId: "original", position: "before" };
  const f = await open(
    {
      protocolVersions: [2],
      v2: {
        replay: [
          {
            sessionUpdate: "cursor_update",
            cursorId: "one",
            anchor: { ...anchor, _meta: { private: "secret" } },
            capabilities: { fork: {} },
          },
        ],
      },
      turns: {
        go: [
          {
            v2Update: {
              sessionUpdate: "cursor_update",
              cursorId: "one",
              anchor: { ...anchor, messageId: "changed" },
            },
          },
          {
            v2Update: {
              sessionUpdate: "cursor_update",
              cursorId: "missing",
              capabilities: { fork: {} },
            },
          },
          { text: "live" },
        ],
        revoke: [
          { v2Update: { sessionUpdate: "cursor_update", cursorId: "one", capabilities: null } },
        ],
      },
    },
    { resumeId: "previous", replayFrom: "start" },
  );
  try {
    expect(f.calls("session/resume")[0]).toMatchObject({ replayFrom: { type: "start" } });
    await f.adapter.turn(input, interactive);
    expect(f.events.filter(({ body }) => body.type === "text")).toEqual([
      { scope: "turn", body: { type: "text", text: "live" } },
    ]);
    expect((await f.adapter.inspect!()).cursors).toEqual([
      { cursorId: "one", anchor, capabilities: { fork: true } },
    ]);
    await f.adapter.turn({ ...input, text: "revoke" }, interactive);
    expect((await f.adapter.inspect!()).cursors).toEqual([
      { cursorId: "one", anchor, capabilities: { fork: false } },
    ]);
    expect(f.calls("session/status")).toHaveLength(0);
  } finally {
    await f.adapter.disconnect();
  }
});

test("v2 keys distinguish edits, intentional repeats and steering from retransmission", async () => {
  const f = await open({
    protocolVersions: [2],
    turns: { go: [{ waitForSteer: true }] },
  });
  const keyed = z.object({ idempotencyKey: z.string().min(1).max(255) });
  try {
    const done = f.adapter.turn(input, interactive);
    await f.agent.until((record) => record.waits.includes("waitForSteer"));
    await f.adapter.steer!({ inputId: "b", text: input.text, submissionId: input.submissionId });
    await done;
    await f.adapter.turn({ ...input, text: "changed" }, interactive);
    await f.adapter.turn({ ...input, text: "changed", submissionId: "attempt:2" }, interactive);
    const keys = f.calls("session/prompt").map((call) => keyed.parse(call).idempotencyKey);
    expect(new Set(keys).size).toBe(4);
    const resumed = await open({ protocolVersions: [2] }, { resumeId: f.adapter.nativeSessionId });
    try {
      await resumed.adapter.turn(input, interactive);
      expect(keyed.parse(resumed.calls("session/prompt")[0]).idempotencyKey).toBe(keys[0]!);
    } finally {
      await resumed.adapter.disconnect();
    }
  } finally {
    await f.adapter.disconnect();
  }
});

test.each([1, 2])("v%i interrupt targets only a cancellable live child", async (version) => {
  const child = (sessionId: string, cancel: boolean) => {
    const update = {
      sessionUpdate: "subagent_update" as const,
      sessionId,
      state: { state: "running" as const },
      capabilities: cancel ? { cancel: {} } : null,
    };
    return version === 1 ? { v1Update: update } : { v2Update: update };
  };
  const f = await open({
    protocolVersions: [version],
    defaultTurn: [
      child("running", true),
      child("revoked", true),
      child("revoked", false),
      child("finished", true),
      { child: { sessionId: "finished", running: false } },
      { notice: { severity: "info", title: "Controls ready" } },
      { waitForCancel: true },
    ],
  });
  try {
    const ready = f.next("notice");
    const done = f.adapter.turn(input, interactive);
    await ready;
    await f.agent.until((record) => record.waits.includes("waitForCancel"));
    expect((await f.adapter.inspect!()).cancellable).toEqual([
      { type: "subagent", sessionId: "running" },
    ]);
    await rejects(f.adapter.cancelWork!({ type: "subagent", sessionId: "revoked" }), {
      code: "unsupported-capability",
    });
    await f.adapter.interrupt();
    expect(await done).toMatchObject({ status: "interrupted" });
    await f.agent.until(
      (record) => record.calls.filter(({ method }) => method === "session/cancel").length >= 2,
    );
    const cancelled = f.calls("session/cancel");
    expect(cancelled).toHaveLength(2);
    expect(cancelled).toContainEqual({ sessionId: "running" });
    expect(cancelled).toContainEqual({ sessionId: f.adapter.nativeSessionId });
  } finally {
    await f.adapter.disconnect();
  }
});

test("v2 interrupt scopes tool and terminal cancellation to advertised live background work", async () => {
  const f = await open({
    protocolVersions: [2],
    defaultTurn: [
      { toolUpdate: { toolCallId: "build", status: "in_progress", capabilities: { cancel: {} } } },
      {
        toolUpdate: {
          toolCallId: "foreground",
          status: "in_progress",
          capabilities: { cancel: {} },
        },
      },
      {
        v2Update: {
          sessionUpdate: "terminal_update",
          terminalId: "logs",
          capabilities: { cancel: {} },
        },
      },
      {
        v2Update: {
          sessionUpdate: "terminal_update",
          terminalId: "revoked",
          capabilities: { cancel: {} },
        },
      },
      { v2Update: { sessionUpdate: "terminal_update", terminalId: "revoked", capabilities: null } },
      {
        state: {
          state: "running",
          background: [
            { type: "tool_call", toolCallId: "build" },
            { type: "tool_call", toolCallId: "unconfirmed" },
            { type: "terminal", terminalId: "logs" },
            { type: "terminal", terminalId: "revoked" },
          ],
        },
      },
      { usage: { used: 10, size: 100 } },
      { waitForCancel: true },
    ],
  });
  try {
    const received = f.next("usage.updated");
    const done = f.adapter.turn(input, interactive);
    await received;
    await f.adapter.interrupt();
    expect(await done).toMatchObject({ status: "interrupted" });
    const sessionId = f.adapter.nativeSessionId;
    expect(f.calls("tool_call/cancel")).toEqual([{ sessionId, toolCallId: "build" }]);
    expect(f.calls("terminal/cancel")).toEqual([{ sessionId, terminalId: "logs" }]);
  } finally {
    await f.adapter.disconnect();
  }
});
