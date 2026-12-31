import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import type { EventScope, NativeAdapter } from "../../adapters/types.ts";
import { runLifecycle } from "../../native.ts";
import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../../testing/fake-agent.ts";
import { acpAuthRequired, type AcpLaunch, type AcpProtocolVersion } from "../api.ts";
import type { AcpConnectDeps } from "../connection/connection.ts";
import type { AcpDiagnosticFields } from "../connection/diagnostics.ts";
import type { AcpDriverHandlers, AcpSteerOutcome, AcpUpdate } from "../driver.ts";
import { createAcpAdapter } from "../test-support.ts";
import { connectAcp } from "../test-support.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const launch: AcpLaunch = { harness: "codex", command: "fake", args: [], version: "1" };
const dual = [1, 2];

function spawner(script: FakeAgentScript) {
  const spawned: FakeAgent[] = [];
  const spawn: AcpConnectDeps["spawn"] = () => {
    const agent = startFakeAgent(script);
    spawned.push(agent);
    return agent;
  };
  return { spawn, spawned };
}

interface Driven {
  updates: AcpUpdate[];
  diagnostics: { event: string; fields: AcpDiagnosticFields }[];
  seen(match: (update: AcpUpdate) => boolean): Promise<void>;
}

function driven(
  answer: AcpDriverHandlers["request"] = async (request) => request.deny(),
): Driven & { handlers: AcpDriverHandlers } {
  const updates: AcpUpdate[] = [];
  const diagnostics: Driven["diagnostics"] = [];
  const waiters: { match(update: AcpUpdate): boolean; resolve(): void }[] = [];
  return {
    updates,
    diagnostics,
    seen: (match) =>
      updates.some(match)
        ? Promise.resolve()
        : new Promise((resolve) => waiters.push({ match, resolve })),
    handlers: {
      diagnostic: (event, fields) => diagnostics.push({ event, fields }),
      update: (_sessionId, update) => {
        updates.push(update);
        for (const waiter of waiters.splice(0))
          if (waiter.match(update)) waiter.resolve();
          else waiters.push(waiter);
      },
      request: answer,
    },
  };
}

async function connect(script: FakeAgentScript, handlers: AcpDriverHandlers) {
  const agents = spawner(script);
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    cache: new Map<string, AcpProtocolVersion>(),
  });
  const agent = () => agents.spawned.at(-1)!;
  const calls = (method: string) =>
    agent()
      .record.calls.filter((call) => call.method === method)
      .map((call) => call.params);
  return { live, connection: live.connection, agents, agent, calls };
}

const textOf = (updates: AcpUpdate[]) =>
  updates.map((update) => (update.type === "text" ? update.text : "")).join("");
const open = { cwd: "C:/agent", mcpServers: [] };

test.each([1, 2])("v%i encodes initial and later config values consistently", async (version) => {
  const f = await connect({ protocolVersions: [version] }, driven().handlers);
  const signal = AbortSignal.timeout(5000);
  const values = [
    { id: "enabled", value: { type: "boolean" as const, value: true } },
    { id: "disabled", value: { type: "boolean" as const, value: false } },
    { id: "model", value: { type: "select" as const, value: "large" } },
  ];
  const expected = [
    { configId: "enabled", type: "boolean", value: true },
    { configId: "disabled", type: "boolean", value: false },
    version === 2
      ? { configId: "model", type: "id", value: "large" }
      : { configId: "model", value: "large" },
  ];
  try {
    const { sessionId } = await runLifecycle(
      f.connection.newSession({ ...open, configOptions: values }, signal),
    );
    for (const { id, value } of values)
      await runLifecycle(f.connection.setConfigOption(sessionId, id, value, signal));
    expect(f.calls("session/new")).toEqual([{ ...open, configOptions: expected }]);
    expect(f.calls("session/set_config_option")).toEqual(
      expected.map((value) => ({ sessionId, ...value })),
    );
  } finally {
    await f.live.close();
  }
});

test.each([1, 2])(
  "v%i retains setup child ownership without authorizing a later turn",
  async (version) => {
    const child = {
      sessionUpdate: "subagent_update" as const,
      sessionId: "setup-child",
      title: "Setup child",
    };
    const nested = { ...child, sessionId: "nested-child", title: "Nested child" };
    const setup = [
      { update: child },
      { sessionId: child.sessionId, update: nested },
      // A cycle cannot change the first child's parent.
      { sessionId: nested.sessionId, update: child },
      { sessionId: "foreign", update: { ...child, sessionId: "foreign-child", title: "Foreign" } },
      {
        sessionId: child.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk" as const,
          messageId: "private",
          content: { type: "text" as const, text: "private child text" },
        },
      },
    ];
    const requests: unknown[] = [];
    const d = driven(async (request) => {
      requests.push(request.data);
      return request.deny();
    });
    const f = await connect(
      {
        protocolVersions: [version],
        newSessionUpdates: [
          ...setup,
          {
            sessionId: nested.sessionId,
            update: { sessionUpdate: "tool_call", toolCallId: "private", title: "Private tool" },
          },
        ],
        v2: {
          newSessionUpdates: [
            ...setup,
            {
              sessionId: "foreign",
              update: { sessionUpdate: "state_update", state: "running" },
            },
            {
              sessionId: nested.sessionId,
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "private",
                title: "Private tool",
              },
            },
            {
              sessionId: "foreign",
              update: {
                sessionUpdate: "cursor_update",
                cursorId: "private",
                anchor: { type: "user_message", messageId: "private", position: "before" },
              },
            },
          ],
        },
        defaultTurn: [
          { permission: { sessionId: nested.sessionId, toolCallId: "before" } },
          version === 1 ? { v1Update: child } : { v2Update: child },
          { permission: { sessionId: nested.sessionId, toolCallId: "parent-only" } },
          version === 1
            ? { sessionId: child.sessionId, v1Update: nested }
            : { sessionId: child.sessionId, v2Update: nested },
          { permission: { sessionId: nested.sessionId, toolCallId: "after" } },
        ],
      },
      d.handlers,
    );
    try {
      const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
      expect(d.updates.filter((update) => update.type === "tool")).toEqual([
        {
          type: "tool",
          toolCallId: 'acp:child:["setup-child","session","setup-child"]',
          created: false,
          child: true,
          kind: "subagent",
          title: `Subagent · ${child.title}`,
        },
        {
          type: "tool",
          toolCallId: 'acp:child:["nested-child","session","nested-child"]',
          created: false,
          child: true,
          kind: "subagent",
          title: `Subagent · ${nested.title}`,
        },
      ]);
      expect(textOf(d.updates)).toBe("");
      expect(d.updates.filter((update) => update.type === "cursor")).toEqual([]);
      await runLifecycle(f.connection.prompt(opened.sessionId, "go"));
      const toolCall = { toolCallId: "after" };
      expect(requests).toMatchObject([version === 1 ? { toolCall } : { subject: { toolCall } }]);
    } finally {
      await f.live.close();
    }
  },
);

test("failed fresh v2 replay discards cursor and reducer state before retry", async () => {
  const anchor = { type: "user_message" as const, messageId: "old", position: "before" };
  const script: FakeAgentScript = {
    protocolVersions: [2],
    v2: {
      rejectResume: true,
      replay: [
        { sessionUpdate: "cursor_update", cursorId: "one", anchor },
        { sessionUpdate: "tool_call_update", toolCallId: "call", title: "stale" },
      ],
    },
    defaultTurn: [
      {
        v2Update: {
          sessionUpdate: "cursor_update",
          cursorId: "one",
          anchor: { ...anchor, messageId: "new" },
        },
      },
      { text: "fresh", messageId: "answer" },
      { tool: { id: "call", title: "Fresh tool" } },
    ],
  };
  const d = driven();
  const f = await connect(script, d.handlers);
  try {
    await rejects(runLifecycle(f.connection.loadSession("saved", open, AbortSignal.timeout(5000))));
    script.v2!.rejectResume = false;
    await runLifecycle(f.connection.resumeSession("saved", open, AbortSignal.timeout(5000)));
    d.updates.length = 0;
    await runLifecycle(f.connection.prompt("saved", "go"));
    expect(d.updates).toContainEqual({
      type: "cursor",
      cursor: {
        cursorId: "one",
        anchor: { ...anchor, messageId: "new" },
        capabilities: { fork: false },
      },
    });
    expect(textOf(d.updates)).toBe("fresh");
    expect(d.updates).toContainEqual({
      type: "tool",
      toolCallId: "call",
      created: true,
      title: "Fresh tool",
      status: "pending",
    });
  } finally {
    await f.live.close();
  }
});

test("failed v2 resume preserves an already-open session", async () => {
  const d = driven();
  const f = await connect(
    {
      protocolVersions: [2],
      v2: { rejectResume: true },
      defaultTurn: [{ text: "still live" }],
    },
    d.handlers,
  );
  try {
    const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
    await rejects(
      runLifecycle(f.connection.loadSession(opened.sessionId, open, AbortSignal.timeout(5000))),
    );
    expect(await runLifecycle(f.connection.prompt(opened.sessionId, "go"))).toMatchObject({
      stopReason: "end_turn",
    });
    expect(textOf(d.updates)).toBe("still live");
  } finally {
    await f.live.close();
  }
});

test("a rejected replay association cannot suppress another open session", async () => {
  const d = driven();
  const f = await connect(
    {
      protocolVersions: [2],
      v2: {
        rejectResume: true,
        replay: [{ sessionUpdate: "subagent_update", sessionId: "fake-session-1" }],
      },
      defaultTurn: [{ text: "independent" }],
    },
    d.handlers,
  );
  try {
    const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
    await rejects(runLifecycle(f.connection.loadSession("saved", open, AbortSignal.timeout(5000))));
    expect(await runLifecycle(f.connection.prompt(opened.sessionId, "go"))).toMatchObject({
      stopReason: "end_turn",
    });
    expect(textOf(d.updates)).toBe("independent");
  } finally {
    await f.live.close();
  }
});

test("an agent that speaks v1 and v2 negotiates v2 on the first start", async () => {
  const f = await connect({ protocolVersions: dual }, driven().handlers);
  expect(f.connection.protocolVersion).toBe(2);
  expect(f.agents.spawned).toHaveLength(1);
  expect(f.calls("initialize")[0]).toMatchObject({
    protocolVersion: 2,
    info: { name: "substrate" },
  });
  expect(f.connection.capabilities).toMatchObject({
    resume: true,
    close: true,
    steering: "native",
    mcp: { http: true, sse: false, stdio: true, acp: false },
  });
  await f.live.close();
});

test("a v1-only agent answering a v2 initialize is restarted on v1", async () => {
  const f = await connect({ protocolVersions: [1] }, driven().handlers);
  expect(f.connection.protocolVersion).toBe(1);
  expect(f.agents.spawned).toHaveLength(2);
  expect(f.calls("initialize")[0]).toMatchObject({ protocolVersion: 1 });
  await f.live.close();
});

test("a v2-only agent negotiates v2 without a restart", async () => {
  const f = await connect({ protocolVersions: [2] }, driven().handlers);
  expect(f.connection.protocolVersion).toBe(2);
  expect(f.agents.spawned).toHaveLength(1);
  await f.live.close();
});

test("the turn ends with the idle state_update, carrying its stop reason and usage", async () => {
  const d = driven();
  const f = await connect(
    {
      protocolVersions: dual,
      commands: ["compact"],
      defaultTurn: [
        { text: "hel", messageId: "m1" },
        { text: "lo", messageId: "m1" },
      ],
      promptUsage: {
        totalTokens: 30,
        inputTokens: 10,
        outputTokens: 20,
        cachedReadTokens: 5,
        cachedWriteTokens: 3,
        thoughtTokens: 2,
      },
    },
    d.handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  expect(d.updates).toContainEqual({ type: "commands", names: ["compact"] });
  const result = await runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  expect(result).toEqual({
    stopReason: "end_turn",
    usage: {
      totalTokens: 30,
      inputTokens: 10,
      outputTokens: 20,
      cachedInputTokens: 5,
      cachedWriteTokens: 3,
      reasoningTokens: 2,
    },
  });
  expect(textOf(d.updates)).toBe("hello");
  await f.live.close();
});

test("an idle that lists a running subagent keeps the turn open for the agent's follow-up", async () => {
  const d = driven();
  const f = await connect(
    {
      protocolVersions: dual,
      defaultTurn: [
        { text: "on it", messageId: "m1" },
        {
          state: {
            state: "idle",
            stopReason: "end_turn",
            background: [{ type: "subagent", sessionId: "child-1" }],
          },
        },
        { text: " (subagent running)", messageId: "m1" },
        { waitForRelease: true },
        { state: { state: "idle", stopReason: "end_turn", background: [] } },
        { text: " (subagent finished)", messageId: "m1" },
        { waitForRelease: true },
        { state: { state: "running" } },
        { text: "done", messageId: "m2" },
      ],
    },
    d.handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  let ended = false;
  const done = runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  void done.then(() => (ended = true));
  const gate = (count: number) =>
    f
      .agent()
      .until((record) => record.waits.filter((step) => step === "waitForRelease").length === count);
  await d.seen((update) => update.type === "text" && update.text === " (subagent running)");
  expect(ended).toBe(false);
  await gate(1);
  f.agent().release();
  await d.seen((update) => update.type === "text" && update.text === " (subagent finished)");
  expect(ended).toBe(false);
  await gate(2);
  f.agent().release();
  expect(await done).toMatchObject({ stopReason: "end_turn" });
  expect(textOf(d.updates)).toBe("on it (subagent running) (subagent finished)done");
  expect(d.diagnostics).toContainEqual({
    event: "acp.turn.waiting",
    fields: expect.objectContaining({ reason: "subagents", nativeSessionId: opened.sessionId }),
  });
  expect(d.diagnostics).toContainEqual({
    event: "acp.turn.waiting",
    fields: expect.objectContaining({ reason: "background-follow-up", deadlineMs: 2_000 }),
  });
  expect(d.diagnostics).toContainEqual({
    event: "acp.turn.ended",
    fields: expect.objectContaining({ stopReason: "end_turn", nativeSessionId: opened.sessionId }),
  });
  await f.live.close();
});

test("root idle waits for a grandchild still running under an idle child", async () => {
  const d = driven();
  const f = await connect(
    {
      protocolVersions: dual,
      defaultTurn: [
        { child: { sessionId: "parent", running: true } },
        { child: { sessionId: "nested", parent: "parent", running: true } },
        { child: { sessionId: "parent", running: false } },
        { state: { state: "idle", stopReason: "end_turn", background: [] } },
        { text: "waiting" },
        { waitForRelease: true },
        { child: { sessionId: "nested", parent: "parent", running: false } },
        { state: { state: "running" } },
        { text: "done", messageId: "report" },
      ],
    },
    d.handlers,
  );
  try {
    const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
    const done = runLifecycle(f.connection.prompt(opened.sessionId, "go"));
    await d.seen((update) => update.type === "text" && update.text === "waiting");
    await f.agent().until((record) => record.waits.includes("waitForRelease"));
    const waits = d.diagnostics.filter(({ event }) => event === "acp.turn.waiting");
    f.agent().release();
    expect(await done).toMatchObject({ stopReason: "end_turn" });
    expect(waits.at(-1)?.fields.reason).toBe("subagents");
    expect(textOf(d.updates)).toBe("waitingdone");
  } finally {
    await f.live.close();
  }
});

test("a cancelled idle with a listed child signals unsettled work to the adapter", async () => {
  const f = await connect(
    {
      protocolVersions: dual,
      v2: { idleBackground: [{ type: "subagent", sessionId: "child-1" }] },
      defaultTurn: [{ text: "a" }, { waitForCancel: true }],
    },
    driven().handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  const done = runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  await f.agent().until((record) => record.waits.includes("waitForCancel"));
  await runLifecycle(f.connection.cancel(opened.sessionId));
  await rejects(done, { code: "request-cancelled" });
  await f.live.close();
});

test("a cancel after foreground idle signals unsettled work instead of success", async () => {
  const f = await connect(
    {
      protocolVersions: dual,
      defaultTurn: [
        { text: "on it" },
        {
          state: {
            state: "idle",
            stopReason: "end_turn",
            background: [{ type: "subagent", sessionId: "child-1" }],
          },
        },
        { waitForRelease: true },
      ],
    },
    driven().handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  const done = runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  await f.agent().until((record) => record.waits.includes("waitForRelease"));
  await runLifecycle(f.connection.cancel(opened.sessionId));
  await rejects(done, { code: "request-cancelled" });
  await f.live.close();
});

test("background work other than a subagent does not hold the turn", async () => {
  const f = await connect(
    {
      protocolVersions: dual,
      v2: {
        idleBackground: [
          { type: "terminal", terminalId: "dev-server" },
          { type: "tool_call", toolCallId: "watcher" },
        ],
      },
      defaultTurn: [{ text: "a" }],
    },
    driven().handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  expect(await runLifecycle(f.connection.prompt(opened.sessionId, "go"))).toMatchObject({
    stopReason: "end_turn",
  });
  await f.live.close();
});

test("tool patches preserve clears and cancellation; text remains append-only", async () => {
  const d = driven();
  const f = await connect(
    {
      protocolVersions: dual,
      defaultTurn: [
        { toolUpdate: { toolCallId: "t1", title: "Read", kind: "read", status: "pending" } },
        { toolUpdate: { toolCallId: "t1", title: null, status: "in_progress" } },
        { toolUpdate: { toolCallId: "t1", status: "completed" } },
        { toolUpdate: { toolCallId: "t2", title: "Stop", status: "cancelled" } },
        { text: "Hel", messageId: "m1" },
        { message: { id: "m1", text: "Hello" } },
        { message: { id: "m1", text: "Bye" } },
      ],
    },
    d.handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  await runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  expect(d.diagnostics).toContainEqual({
    event: "acp.message.rewrite-dropped",
    fields: expect.objectContaining({ previousLength: 5, nextLength: 3 }),
  });
  const diagnosticText = JSON.stringify(d.diagnostics);
  expect(diagnosticText).not.toContain("Hello");
  expect(diagnosticText).not.toContain("Bye");
  expect(d.updates.filter((update) => update.type === "tool")).toEqual([
    {
      type: "tool",
      toolCallId: "t1",
      created: true,
      title: "Read",
      kind: "read",
      status: "pending",
    },
    { type: "tool", toolCallId: "t1", created: false, title: null, status: "in_progress" },
    { type: "tool", toolCallId: "t1", created: false, status: "completed" },
    { type: "tool", toolCallId: "t2", created: true, title: "Stop", status: "cancelled" },
  ]);
  expect(textOf(d.updates)).toBe("Hello");
  await f.live.close();
});

test("permission and form elicitation requests reach the host and return its answers", async () => {
  const d = driven(async (request) =>
    request.parse(
      request.kind === "permission" ? "allow" : { action: "accept", content: { name: "Ada" } },
    ),
  );
  const schema = { type: "object" as const, properties: { name: { type: "string" as const } } };
  const f = await connect(
    {
      protocolVersions: dual,
      defaultTurn: [
        { permission: { toolCallId: "t1" } },
        { elicitation: { message: "Name?", requestedSchema: schema } },
      ],
    },
    d.handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  expect(await runLifecycle(f.connection.prompt(opened.sessionId, "go"))).toMatchObject({
    stopReason: "end_turn",
  });
  expect(f.agent().record.permissions).toEqual([
    { outcome: { outcome: "selected", optionId: "allow" } },
  ]);
  expect(f.agent().record.elicitations).toEqual([{ action: "accept", content: { name: "Ada" } }]);
  await f.live.close();
});

test("a prompt during the turn steers it natively; without a turn nothing is sent", async () => {
  const d = driven();
  const f = await connect(
    { protocolVersions: dual, defaultTurn: [{ text: "a" }, { waitForSteer: true }, { text: "b" }] },
    d.handlers,
  );
  const opened = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  expect(await runLifecycle(f.connection.steer(opened.sessionId, "early"))).toBe("promptRequired");
  const done = runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  await d.seen((update) => update.type === "text" && update.text === "a");
  expect(await runLifecycle(f.connection.steer(opened.sessionId, "more"))).toBe("injected");
  expect(await done).toMatchObject({ stopReason: "end_turn" });
  expect(f.agent().record.steers).toEqual(["more"]);
  expect(f.calls("session/prompt")).toHaveLength(2);
  expect(textOf(d.updates)).toBe("ab");
  await f.live.close();
});

function heldSteer(
  steer: () => Promise<AcpSteerOutcome>,
  agent: () => FakeAgent,
): AcpDriverHandlers["request"] {
  return async (request) => {
    void steer();
    await agent().until(
      (record) => record.calls.filter((call) => call.method === "session/prompt").length === 2,
    );
    return request.parse("allow");
  };
}

test("a steer still held when the turn goes idle is withdrawn and reports promptRequired", async () => {
  let steered: Promise<AcpSteerOutcome> | undefined;
  let sessionId = "";
  const f = await connect(
    {
      protocolVersions: dual,
      v2: { holdPrompts: true, honorCancelRequest: true },
      defaultTurn: [{ permission: { toolCallId: "t1" } }],
    },
    driven(
      heldSteer(
        () => (steered = runLifecycle(f.connection.steer(sessionId, "more"))),
        () => f.agent(),
      ),
    ).handlers,
  );
  sessionId = (await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000))))
    .sessionId;
  expect(await runLifecycle(f.connection.prompt(sessionId, "go"))).toMatchObject({
    stopReason: "end_turn",
  });
  expect(f.calls("session/prompt")).toHaveLength(2);
  expect(await steered).toBe("promptRequired");
  expect(f.calls("$/cancel_request")).toEqual([{ sessionId, text: "more" }]);
  expect(f.agent().record.steers).toEqual([]);
  await f.live.close();
});

test("a held steer the agent inserts after the idle extends the turn to the next idle", async () => {
  const d = driven(
    heldSteer(
      () => (steered = runLifecycle(f.connection.steer(sessionId, "more"))),
      () => f.agent(),
    ),
  );
  let steered: Promise<AcpSteerOutcome> = Promise.resolve("promptRequired");
  let sessionId = "";
  const f = await connect(
    {
      protocolVersions: dual,
      v2: { holdPrompts: true },
      defaultTurn: [{ permission: { toolCallId: "t1" } }, { text: "first" }],
      turns: { more: [{ text: "second", messageId: "m2" }] },
    },
    d.handlers,
  );
  sessionId = (await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000))))
    .sessionId;
  expect(await runLifecycle(f.connection.prompt(sessionId, "go"))).toMatchObject({
    stopReason: "end_turn",
  });
  expect(await steered).toBe("injected");
  expect(textOf(d.updates)).toBe("firstsecond");
  await f.live.close();
});

test("cancel ends the turn with the cancelled idle and cancels pending requests", async () => {
  const opened = Promise.withResolvers<void>();
  const d = driven(async (request, signal) => {
    opened.resolve();
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    return request.cancelled();
  });
  const f = await connect(
    { protocolVersions: dual, defaultTurn: [{ permission: { toolCallId: "t1" } }] },
    d.handlers,
  );
  const session = await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  const done = runLifecycle(f.connection.prompt(session.sessionId, "go"));
  await opened.promise;
  await runLifecycle(f.connection.cancel(session.sessionId));
  expect(await done).toMatchObject({ stopReason: "cancelled" });
  expect(f.agent().record.permissions).toEqual([{ outcome: { outcome: "cancelled" } }]);
  await f.live.close();
});

test("auth uses auth/login and auth/logout, and maps v2 method descriptors", async () => {
  const f = await connect(
    {
      protocolVersions: dual,
      requireAuth: true,
      v2: {
        authMethods: [
          { methodId: "agent-login", type: "agent", name: "Log in" },
          {
            methodId: "terminal-login",
            type: "terminal",
            name: "Terminal",
            args: ["--login"],
            env: [{ name: "INTERACTIVE", value: "1" }],
          },
        ],
      },
    },
    driven().handlers,
  );
  expect(f.connection.authMethods).toEqual([
    { id: "agent-login", name: "Log in", type: "agent" },
    {
      id: "terminal-login",
      name: "Terminal",
      type: "terminal",
      args: ["--login"],
      env: { INTERACTIVE: "1" },
    },
  ]);
  expect(f.connection.capabilities.logout).toBe(true);
  await rejects(runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000))), {
    code: acpAuthRequired,
  });
  await runLifecycle(f.connection.authenticate("agent-login", AbortSignal.timeout(5000)));
  await runLifecycle(f.connection.newSession(open, AbortSignal.timeout(5000)));
  await runLifecycle(f.connection.logout(AbortSignal.timeout(5000)));
  expect(f.calls("auth/login")).toEqual([{ methodId: "agent-login" }]);
  expect(f.calls("auth/logout")).toHaveLength(1);
  await f.live.close();
});

test("auth/status reports the v2 agent's sign-in state", async () => {
  const f = await connect(
    {
      protocolVersions: dual,
      requireAuth: true,
      v2: {
        capabilities: { session: {}, auth: { status: {} } },
        authMethods: [{ methodId: "agent-login", type: "agent", name: "Log in" }],
      },
    },
    driven().handlers,
  );
  expect(f.connection.capabilities.authStatus).toBe(true);
  expect(await runLifecycle(f.connection.authStatus(AbortSignal.timeout(5000)))).toEqual({
    state: "unauthenticated",
  });
  await runLifecycle(f.connection.authenticate("agent-login", AbortSignal.timeout(5000)));
  expect(await runLifecycle(f.connection.authStatus(AbortSignal.timeout(5000)))).toEqual({
    state: "authenticated",
  });
  expect(f.calls("auth/status")).toHaveLength(2);
  await f.live.close();
});

test("a provided MCP server answers the agent's mcp/message requests on v2", async () => {
  const f = await connect(
    {
      protocolVersions: dual,
      v2: { capabilities: { session: { mcp: { acp: {} } } } },
      defaultTurn: [{ mcp: { server: "substrate", method: "tools/list" } }],
    },
    driven().handlers,
  );
  expect(f.connection.capabilities.mcp).toEqual({
    http: false,
    sse: false,
    stdio: false,
    acp: true,
  });
  const served = f.connection.provideMcpServer!("substrate", (request) => ({
    result: { method: request.method },
  }));
  const opened = await runLifecycle(
    f.connection.newSession(
      { cwd: "C:/agent", mcpServers: [served.declaration] },
      AbortSignal.timeout(5000),
    ),
  );
  expect(f.calls("session/new")[0]).toMatchObject({
    mcpServers: [{ type: "acp", name: "substrate", serverId: served.declaration.serverId }],
  });
  await runLifecycle(f.connection.prompt(opened.sessionId, "go"));
  expect(f.agent().record.mcp).toEqual([{ result: { method: "tools/list" } }]);
  await served.dispose();
  await f.live.close();
});

test("loading a session resumes it with a replay from the start", async () => {
  const f = await connect({ protocolVersions: dual }, driven().handlers);
  await runLifecycle(f.connection.loadSession("native-1", open, AbortSignal.timeout(5000)));
  await runLifecycle(f.connection.resumeSession("native-1", open, AbortSignal.timeout(5000)));
  expect(f.calls("session/resume")).toMatchObject([
    { sessionId: "native-1", replayFrom: { type: "start" } },
    { sessionId: "native-1" },
  ]);
  expect(f.calls("session/resume")[1]).not.toHaveProperty("replayFrom");
  await f.live.close();
});

test("the adapter runs a v2 turn, a native steer and an interrupt end to end", async () => {
  const events: { body: HarnessEventBody; scope: EventScope }[] = [];
  let agent: FakeAgent | undefined;
  const adapter: NativeAdapter = await createAcpAdapter(
    {
      launch,
      prefixChannel: "instructions",
      prefix: "",
      context: {
        directory: "C:/agent",
        emit: (body, scope = "turn") => events.push({ body, scope }),
      },
    },
    {
      spawn: () =>
        (agent = startFakeAgent({
          protocolVersions: dual,
          defaultTurn: [{ text: "a" }, { waitForSteer: true }, { text: "b" }],
          turns: { stop: [{ waitForCancel: true }] },
        })),
      cache: new Map<string, AcpProtocolVersion>(),
    },
  );
  expect(adapter.capabilities).toMatchObject({ steer: true, steerEvidence: true });
  const done = adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  await agent!.until((record) => record.waits.includes("waitForSteer"));
  await adapter.steer!({ inputId: "b", text: "more" });
  expect(await done).toEqual({ status: "completed", consumedInputIds: ["a", "b"] });
  expect(events.map((event) => event.body)).toContainEqual({
    type: "input.consumed",
    inputId: "b",
  });

  const stopped = adapter.turn({ inputIds: ["c"], text: "stop" }, { mode: "interactive" });
  await agent!.until((record) => record.waits.includes("waitForCancel"));
  await adapter.interrupt();
  expect(await stopped).toMatchObject({ status: "interrupted" });
  await adapter.disconnect();
});
