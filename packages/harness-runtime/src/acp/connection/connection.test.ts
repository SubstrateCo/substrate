import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../../testing/fake-agent.ts";
import type { AcpLaunch, AcpProtocolVersion } from "../api.ts";
import { connectAcp, type AcpConnectDeps } from "./connection.ts";
import type { AcpDiagnosticFields } from "./diagnostics.ts";
import type { AcpDriverHandlers, AcpTransport, ProtocolDriver } from "../driver.ts";
import { v1Driver } from "../v1/driver.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { join } from "node:path";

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

const launch: AcpLaunch = { harness: "codex", command: "fake", args: [], version: "1" };
const handlers: AcpDriverHandlers = {
  update: () => {},
  request: async (request) => request.deny(),
};

const v2Probe: ProtocolDriver = {
  version: 2,
  async initialize(transport: AcpTransport) {
    const writer = transport.output.getWriter();
    const request = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 2 } };
    await writer.write(new TextEncoder().encode(`${JSON.stringify(request)}\n`));
    writer.releaseLock();
    const reader = transport.input.getReader();
    let line = "";
    while (!line.includes("\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      line += new TextDecoder().decode(chunk.value);
    }
    reader.releaseLock();
    const response = JSON.parse(line.split("\n")[0]!);
    if (response.error) return { type: "retry", versions: response.error.data.supported };
    return { type: "retry", versions: [response.result.protocolVersion] };
  },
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
    drivers: [v1Driver, v2Probe],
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
    drivers: [v1Driver, v2Probe],
    cache,
  });
  expect(again.spawned).toHaveLength(1);
  expect(cache.get("agent:fake-agent@1.0.0")).toBe(1);
  await next.close();
});

test("an agent that selects a lower version is restarted with that version", async () => {
  const agents = spawner({ protocolVersions: [1] });
  const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: agents.spawn,
    drivers: [v1Driver, v2Probe],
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
