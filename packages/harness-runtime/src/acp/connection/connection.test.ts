import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../../testing/fake-agent.ts";
import type { AcpLaunch, AcpProtocolVersion } from "../api.ts";
import type { AcpDriverHandlers, ProtocolDriver } from "../driver.ts";
import { v1Driver } from "../v1/driver.ts";
import { v2Driver } from "../v2/driver.ts";
import { connectAcp, type AcpConnectDeps, type AcpProcess } from "./connection.ts";
import type { AcpDiagnosticFields } from "./diagnostics.ts";
import { expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { join } from "node:path";

test("an async sandbox that starts after cancellation is stopped before ACP initialization", async () => {
  const pending = Promise.withResolvers<AcpProcess>();
  const launching = Promise.withResolvers<void>();
  const abort = new AbortController();
  let stopped = false;
  const result = connectAcp(launch, "C:/agent", handlers, abort.signal, {
    spawn: () => {
      launching.resolve();
      return pending.promise;
    },
  }).catch((error: Error) => error);
  await launching.promise;
  abort.abort();
  const agent = startFakeAgent({ protocolVersions: [1] });
  pending.resolve({
    ...agent,
    stop: async () => {
      stopped = true;
      await agent.stop();
    },
  });
  expect(await result).toBe(abort.signal.reason);
  expect(stopped).toBe(true);
  expect(agent.record.calls).toEqual([]);
});

test("ACP session diagnostics include harness and model but not session content", async () => {
  const agents = spawner({ protocolVersions: [1] });
  const entries: { event: string; fields: AcpDiagnosticFields }[] = [];
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    drivers: [v1Driver],
    cache: new Map<string, AcpProtocolVersion>(),
    model: "test-model",
    log: (event, fields) => entries.push({ event, fields }),
  });
  try {
    await live.connection.newSession(
      { cwd: "C:/private-workspace", mcpServers: [] },
      AbortSignal.timeout(5000),
    );
  } finally {
    await live.close();
  }
  expect(entries).toContainEqual({
    event: "acp.operation.completed",
    fields: expect.objectContaining({
      operation: "newSession",
      harness: "codex",
      model: "test-model",
      connectionId: expect.any(String),
    }),
  });
  expect(entries.at(-1)?.event).toBe("acp.connect.closed");
  expect(entries.some((entry) => entry.event === "acp.process.exited")).toBe(false);
  expect(JSON.stringify(entries)).not.toContain("private-workspace");
});

test("diagnostics learn the native model and preserve auth failures before fallback handling", async () => {
  const agents = spawner({
    protocolVersions: [1],
    requireAuth: true,
    agentCapabilities: { sessionCapabilities: { options: {} } },
    configOptions: [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "native-default",
        options: [{ value: "native-default", name: "Default" }],
      },
    ],
  });
  const entries: { event: string; fields: AcpDiagnosticFields }[] = [];
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    drivers: [v1Driver],
    cache: new Map<string, AcpProtocolVersion>(),
    log: (event, fields) => entries.push({ event, fields }),
  });
  try {
    await live.connection.sessionOptions("C:/agent", AbortSignal.timeout(5000));
    await rejects(
      live.connection.newSession({ cwd: "C:/agent", mcpServers: [] }, AbortSignal.timeout(5000)),
      { code: "native-auth-required" },
    );
  } finally {
    await live.close();
  }
  expect(entries).toContainEqual({
    event: "acp.operation.completed",
    fields: expect.objectContaining({ operation: "sessionOptions", model: "native-default" }),
  });
  expect(entries).toContainEqual({
    event: "acp.operation.failed",
    fields: expect.objectContaining({
      operation: "newSession",
      harness: "codex",
      model: "native-default",
      level: "error",
      code: "native-auth-required",
    }),
  });
});

test("negotiation diagnostics explain the offered version and cache reuse", async () => {
  const entries: { event: string; fields: AcpDiagnosticFields }[] = [];
  const cache = new Map<string, AcpProtocolVersion>();
  const agents = spawner({ protocolVersions: [1] });
  const deps = {
    spawn: agents.spawn,
    cache,
    log: (event: string, fields: AcpDiagnosticFields) => entries.push({ event, fields }),
  };
  const first = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), deps);
  await first.close();
  expect(entries).toContainEqual({
    event: "acp.protocol.retry",
    fields: expect.objectContaining({ protocolVersion: 2, offeredVersions: "1", nextVersion: 1 }),
  });
  const next = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), deps);
  await next.close();
  expect(entries).toContainEqual({
    event: "acp.connect.started",
    fields: expect.objectContaining({ protocolVersion: 1, cached: true }),
  });
});

const launch: AcpLaunch = { harness: "codex", command: "fake", args: [], version: "1" };
const handlers: AcpDriverHandlers = {
  update: () => {},
  request: async (request) => request.deny(),
};

function spawner(script: FakeAgentScript) {
  const spawned: FakeAgent[] = [];
  const stopped: FakeAgent[] = [];
  const spawn: AcpConnectDeps["spawn"] = () => {
    const agent = startFakeAgent(script);
    spawned.push(agent);
    return {
      ...agent,
      stop: async () => {
        stopped.push(agent);
        await agent.stop();
      },
    };
  };
  return { spawn, spawned, stopped };
}

test("a -32022 answer restarts the agent and initializes with a supported version", async () => {
  const agents = spawner({ protocolVersions: [1], rejectUnsupportedVersion: true });
  const cache = new Map<string, AcpProtocolVersion>();
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    drivers: [v1Driver, v2Driver],
    cache,
  });
  expect(live.connection.protocolVersion).toBe(1);
  expect(agents.spawned).toHaveLength(2);
  expect(agents.stopped).toEqual([agents.spawned[0]!]);
  expect(agents.spawned[1]!.record.calls[0]).toMatchObject({
    method: "initialize",
    params: { protocolVersion: 1 },
  });
  await live.close();

  const again = spawner({ protocolVersions: [1], rejectUnsupportedVersion: true });
  const next = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: again.spawn,
    drivers: [v1Driver, v2Driver],
    cache,
  });
  expect(again.spawned).toHaveLength(1);
  await next.close();
});

test("an already cancelled connection never starts an agent", async () => {
  const agents = spawner({});
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  await rejects(
    connectAcp(launch, "C:/agent", handlers, controller.signal, { spawn: agents.spawn }),
    /cancelled/,
  );
  expect(agents.spawned).toHaveLength(0);
});

test("cancellation during negotiation prevents the next process start", async () => {
  const agents = spawner({});
  const controller = new AbortController();
  const probe: ProtocolDriver = {
    version: 2,
    initialize: async () => {
      controller.abort(new Error("cancelled"));
      return { type: "retry", versions: [1] };
    },
  };
  await rejects(
    connectAcp(launch, "C:/agent", handlers, controller.signal, {
      spawn: agents.spawn,
      drivers: [probe, v1Driver],
      cache: new Map<string, AcpProtocolVersion>(),
    }),
    /cancelled/,
  );
  expect(agents.spawned).toHaveLength(1);
  expect(agents.stopped).toEqual(agents.spawned);
});

test("an initialize deadline that passes while a rejected version stops fails as a timeout", async () => {
  const deadline = new AbortController();
  const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  const spawned: FakeAgent[] = [];
  const probe: ProtocolDriver = {
    version: 2,
    initialize: async () => ({ type: "retry", versions: [1] }),
  };
  try {
    await rejects(
      connectAcp(launch, "C:/agent", handlers, new AbortController().signal, {
        spawn: () => {
          const agent = startFakeAgent({});
          spawned.push(agent);
          return {
            ...agent,
            stop: async () => {
              await agent.stop();
              deadline.abort(new DOMException("The operation timed out.", "TimeoutError"));
            },
          };
        },
        drivers: [probe, v1Driver],
        cache: new Map<string, AcpProtocolVersion>(),
      }),
      { code: "process-timeout" },
    );
  } finally {
    timeout.mockRestore();
  }
  expect(spawned).toHaveLength(1);
});

test("concurrent connection closes stop the process once", async () => {
  const agents = spawner({});
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    drivers: [v1Driver],
    cache: new Map<string, AcpProtocolVersion>(),
  });
  await Promise.all([live.close(), live.close()]);
  expect(agents.stopped).toEqual(agents.spawned);
});

test("different argument boundaries never share a negotiated version cache entry", async () => {
  const cache = new Map<string, AcpProtocolVersion>();
  const first = await connectAcp(
    { ...launch, args: ["a b", "c"] },
    "C:/agent",
    handlers,
    AbortSignal.timeout(5000),
    { spawn: spawner({ protocolVersions: [1] }).spawn, cache },
  );
  await first.close();
  const next = await connectAcp(
    { ...launch, args: ["a", "b c"] },
    "C:/agent",
    handlers,
    AbortSignal.timeout(5000),
    { spawn: spawner({ protocolVersions: [1, 2] }).spawn, cache },
  );
  try {
    expect(next.connection.protocolVersion).toBe(2);
  } finally {
    await next.close();
  }
});

test("an agent that selects a lower version is restarted with that version", async () => {
  const agents = spawner({ protocolVersions: [1] });
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    drivers: [v1Driver, v2Driver],
    cache: new Map<string, AcpProtocolVersion>(),
  });
  expect(live.connection.protocolVersion).toBe(1);
  expect(agents.spawned).toHaveLength(2);
  await live.close();
});

test("an agent with no common version fails as unsupported", async () => {
  const agents = spawner({ protocolVersions: [3], rejectUnsupportedVersion: true });
  await rejects(
    connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
      spawn: agents.spawn,
      drivers: [v1Driver],
      cache: new Map<string, AcpProtocolVersion>(),
    }),
    { code: "unsupported-capability" },
  );
  expect(agents.stopped).toEqual(agents.spawned);
});

test("a spawned stdio agent initializes, and its exit closes the connection", async () => {
  const stdio: AcpLaunch = {
    harness: "opencode",
    command: process.execPath,
    args: [join(__dirname, "..", "..", "testing", "fake-agent.ts")],
    env: { FAKE_ACP_SCRIPT: JSON.stringify({ defaultTurn: [{ text: "hi" }, { exit: 3 }] }) },
    version: "1",
  };
  const live = await connectAcp(stdio, __dirname, handlers, AbortSignal.timeout(20_000), {
    cache: new Map<string, AcpProtocolVersion>(),
  });
  const connection = live.connection;
  const opened = await connection.newSession(
    { cwd: __dirname, mcpServers: [] },
    AbortSignal.timeout(5000),
  );
  await rejects(connection.prompt(opened.sessionId, "go"), {
    code: "disconnected",
  });
  await connection.closed;
  await live.close();
}, 30_000);
