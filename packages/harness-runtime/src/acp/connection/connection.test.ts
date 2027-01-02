import type { HarnessError } from "../../errors.ts";
import { runLifecycle } from "../../native.ts";
import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../../testing/fake-agent.ts";
import type { AcpLaunch, AcpProtocolVersion } from "../api.ts";
import type { AcpDriverHandlers, ProtocolDriver } from "../driver.ts";
import { connectAcp } from "../test-support.ts";
import { v1Driver } from "../v1/driver.ts";
import { v2Driver } from "../v2/driver.ts";
import type { AcpConnectDeps } from "./connection.ts";
import type { AcpDiagnosticFields } from "./diagnostics.ts";
import { expect, spyOn, test } from "bun:test";
import { rejects, throws } from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import * as timers from "node:timers/promises";

test.skipIf(process.platform === "win32").each(["close", "exit", "cancel"])(
  "native ACP %s cleans up a descendant that ignores SIGTERM",
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), "acp-process-tree-"));
    const marker = join(root, "worker");
    let parentPid: number | undefined;
    let workerPid: number | undefined;
    let live: Awaited<ReturnType<typeof connectAcp>> | undefined;
    const workerReady = async () => {
      for (let attempt = 0; attempt < 500; attempt++) {
        const pid = await readFile(marker, "utf8").catch(() => "");
        if (pid) {
          workerPid = Number(pid);
          return;
        }
        await timers.setTimeout(10);
      }
      throw new Error("descendant did not start");
    };
    const controller = new AbortController();
    const stdio: AcpLaunch = {
      harness: "opencode",
      command: process.execPath,
      args: [
        "-e",
        `
          const { spawn } = require("node:child_process");
          spawn(process.execPath, ["-e", \`
            process.on("SIGTERM", () => {});
            setTimeout(() => process.exit(), 15000);
            require("node:fs").writeFileSync(process.env.ACP_WORKER_MARKER, String(process.pid));
          \`], { stdio: ["ignore", "inherit", "inherit"] });
          setTimeout(() => process.exit(), 15000);
          require(${JSON.stringify(join(__dirname, "..", "..", "testing", "fake-agent.ts"))});
        `,
      ],
      env: {
        ACP_WORKER_MARKER: marker,
        FAKE_ACP_SCRIPT: JSON.stringify({ defaultTurn: [{ exit: 3 }] }),
      },
      version: "1",
    };
    try {
      const connecting = connectAcp(stdio, root, handlers, controller.signal, {
        cache: new Map<string, AcpProtocolVersion>(),
        drivers:
          mode === "cancel"
            ? [
                {
                  version: 1,
                  initialize: async () => {
                    await workerReady();
                    controller.abort(new Error("tree test cancelled"));
                    return new Promise(() => {});
                  },
                },
              ]
            : [v1Driver],
        log: (event, fields) => {
          if (event === "acp.process.started") parentPid = Number(fields.pid);
        },
      });
      if (mode === "cancel") {
        await rejects(connecting, /tree test cancelled/);
      } else {
        live = await connecting;
        await workerReady();
        if (mode === "close") await live.close();
        else {
          const opened = await runLifecycle(
            live.connection.newSession({ cwd: root, mcpServers: [] }, controller.signal),
          );
          await rejects(runLifecycle(live.connection.prompt(opened.sessionId, "exit")), {
            code: "disconnected",
          });
          await live.connection.closed;
        }
      }
      // Exit cleanup runs after bounded stdout drain and before the owner closes its scope.
      for (let attempt = 0; attempt < 500; attempt++) {
        try {
          process.kill(workerPid!, 0);
        } catch {
          break;
        }
        await timers.setTimeout(10);
      }
      throws(() => process.kill(workerPid!, 0), { code: "ESRCH" });
    } finally {
      await live?.close();
      for (const pid of [workerPid, parentPid]) {
        if (!pid) continue;
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // The fixture has already stopped.
        }
      }
      await rm(root, { recursive: true, force: true });
    }
  },
  15_000,
);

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
    await runLifecycle(
      live.connection.newSession(
        { cwd: "C:/private-workspace", mcpServers: [] },
        AbortSignal.timeout(5000),
      ),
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
    await runLifecycle(live.connection.sessionOptions("C:/agent", AbortSignal.timeout(5000)));
    await rejects(
      runLifecycle(
        live.connection.newSession({ cwd: "C:/agent", mcpServers: [] }, AbortSignal.timeout(5000)),
      ),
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

test("cancellation stops a process even if initialize ignores its signal", async () => {
  const agents = spawner({});
  const controller = new AbortController();
  const driver: ProtocolDriver = {
    version: 1,
    initialize: () => {
      controller.abort(new Error("discovery cancelled"));
      return new Promise(() => {});
    },
  };
  await rejects(
    connectAcp(launch, "C:/agent", handlers, controller.signal, {
      spawn: agents.spawn,
      drivers: [driver],
    }),
    /discovery cancelled/,
  );
  expect(agents.stopped).toHaveLength(1);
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
  const opened = await runLifecycle(
    connection.newSession({ cwd: __dirname, mcpServers: [] }, AbortSignal.timeout(5000)),
  );
  await rejects(runLifecycle(connection.prompt(opened.sessionId, "go")), {
    code: "disconnected",
  });
  await connection.closed;
  await live.close();
}, 30_000);

test.each([1, 2])(
  "v%i preserves prompt output when exit precedes final stdout",
  async (version) => {
    const agent = startFakeAgent({
      protocolVersions: [version],
      defaultTurn: [{ waitForRelease: true }, { text: "final output" }],
    });
    const exited = Promise.withResolvers<Error>();
    const observed = Promise.withResolvers<void>();
    const text: string[] = [];
    const input = agent.transport.input.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          controller.enqueue(chunk);
          if (new TextDecoder().decode(chunk).includes('"stopReason":"end_turn"'))
            controller.terminate();
        },
      }),
    );
    const live = await connectAcp(
      launch,
      "C:/agent",
      {
        ...handlers,
        update: (_sessionId, update) => {
          if (update.type === "text") text.push(update.text);
        },
      },
      AbortSignal.timeout(5000),
      {
        spawn: () => ({
          ...agent,
          transport: { ...agent.transport, input },
          exited: exited.promise,
        }),
        drivers: [version === 1 ? v1Driver : v2Driver],
        cache: new Map<string, AcpProtocolVersion>(),
        log: (event) => {
          if (event === "acp.process.exited") observed.resolve();
        },
      },
    );
    try {
      const opened = await runLifecycle(
        live.connection.newSession({ cwd: "C:/agent", mcpServers: [] }, AbortSignal.timeout(5000)),
      );
      const done = runLifecycle(live.connection.prompt(opened.sessionId, "go")).catch(
        (error: HarnessError) => error,
      );
      await agent.until((record) => record.waits.includes("waitForRelease"));
      exited.resolve(new Error("agent exited before stdout drained"));
      await observed.promise;
      agent.release();
      expect(await done).toMatchObject({ stopReason: "end_turn" });
      expect(text.join("")).toBe("final output");
      await live.connection.closed;
    } finally {
      await live.close();
    }
  },
);

test.each(["deadline", "disconnect"])(
  "exit with stuck stdout closes on %s",
  async (close) => {
    const agent = startFakeAgent({ defaultTurn: [{ waitForRelease: true }] });
    const exited = Promise.withResolvers<Error>();
    const observed = Promise.withResolvers<void>();
    let stopped = 0;
    const live = await connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
      spawn: () => ({
        ...agent,
        exited: exited.promise,
        stop: async () => {
          stopped++;
          await agent.stop();
        },
      }),
      drivers: [v1Driver],
      cache: new Map<string, AcpProtocolVersion>(),
      log: (event) => {
        if (event === "acp.process.exited") observed.resolve();
      },
    });
    try {
      const opened = await runLifecycle(
        live.connection.newSession({ cwd: "C:/agent", mcpServers: [] }, AbortSignal.timeout(5000)),
      );
      const done = runLifecycle(live.connection.prompt(opened.sessionId, "go")).catch(
        (error: HarnessError) => error,
      );
      await agent.until((record) => record.waits.includes("waitForRelease"));
      exited.resolve(new Error("descendant holds stdout open"));
      await observed.promise;
      if (close === "disconnect") await live.close();
      await live.connection.closed;
      expect(await done).toMatchObject({ code: "disconnected" });
    } finally {
      await live.close();
    }
    expect(stopped).toBe(1);
    expect(agent.transport.input.locked).toBe(false);
  },
  3000,
);

test.each([1, 2])("v%i initializes from final stdout after process exit", async (version) => {
  const agent = startFakeAgent({ protocolVersions: [version] });
  const exited = Promise.withResolvers<Error>();
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const input = agent.transport.input.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, controller) {
        received.resolve();
        await release.promise;
        controller.enqueue(chunk);
      },
    }),
  );
  const connecting = connectAcp(launch, "C:/agent", handlers, AbortSignal.timeout(5000), {
    spawn: () => ({ ...agent, transport: { ...agent.transport, input }, exited: exited.promise }),
    drivers: [version === 1 ? v1Driver : v2Driver],
    cache: new Map<string, AcpProtocolVersion>(),
  });
  void connecting.catch(() => {});
  try {
    await received.promise;
    exited.resolve(new Error("exit before initialize response is read"));
    await setImmediate();
    release.resolve();
    const live = await connecting;
    try {
      expect(live.connection.protocolVersion).toBe(version);
    } finally {
      await live.close();
    }
  } finally {
    release.resolve();
    await agent.stop();
  }
});
