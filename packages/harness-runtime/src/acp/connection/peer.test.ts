import { runLifecycle } from "../../native.ts";
import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../../testing/fake-agent.ts";
import {
  acpAuthRequired,
  type AcpConfigOption,
  type AcpLaunch,
  type AcpProtocolVersion,
} from "../api.ts";
import type { ProtocolDriver } from "../driver.ts";
import { readPeerQuota } from "../read-quota.ts";
import { v1Driver } from "../v1/driver.ts";
import { openAcpPeerWith } from "./peer.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";

const launch: AcpLaunch = { harness: "claude", command: "fake", args: [], version: "1" };

async function open(script: FakeAgentScript, agentLaunch = launch) {
  let agent: FakeAgent | undefined;
  const peer = await runLifecycle(
    openAcpPeerWith(
      agentLaunch,
      { cwd: "C:/agent", signal: AbortSignal.timeout(5000) },
      {
        spawn: () => (agent = startFakeAgent(script)),
        cache: new Map<string, AcpProtocolVersion>(),
      },
    ),
  );
  const methods = () => agent!.record.calls.map((call) => call.method);
  return { peer, agent: agent!, methods };
}

const configOptions = [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select" as const,
    currentValue: "small",
    options: [
      { group: "fast", name: "Fast", options: [{ value: "small", name: "Small" }] },
      {
        group: "smart",
        name: "Smart",
        options: [{ value: "large", name: "Large", description: "Slow" }],
      },
    ],
  },
  { id: "plan", name: "Plan mode", type: "boolean" as const, currentValue: false },
];

const flattened: AcpConfigOption[] = [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "small",
    values: [
      { value: "small", name: "Small" },
      { value: "large", name: "Large", description: "Slow" },
    ],
  },
  { id: "plan", name: "Plan mode", type: "boolean", currentValue: false, values: [] },
];

test("the peer reports the agent's advertised capabilities and sign-in methods", async () => {
  const { peer } = await open({
    agentInfo: { name: "claude-agent-acp", version: "0.109.0" },
    agentCapabilities: {
      loadSession: true,
      mcpCapabilities: { http: true },
      sessionCapabilities: {
        systemPrompt: { mode: { override: {} } },
        close: {},
        additionalDirectories: {},
      },
      auth: { logout: {} },
    },
    meta: { steering: { supported: true } },
    authMethods: [
      { id: "login", name: "Log in", type: "terminal", args: ["--login"] },
      { id: "key", name: "API key" },
    ],
  });
  expect(peer.agentInfo).toEqual({ name: "claude-agent-acp", version: "0.109.0" });
  expect(peer.capabilities).toEqual({
    loadSession: true,
    resume: false,
    close: true,
    delete: false,
    sessionOptions: false,
    sessionStatus: false,
    sessionTitle: false,
    additionalDirectories: true,
    systemPrompt: { append: true, override: true },
    mcp: { http: true, sse: false, stdio: true, acp: false },
    steering: "extension",
    logout: true,
    authStatus: false,
    quota: false,
  });
  expect(peer.authMethods).toEqual([
    { id: "login", name: "Log in", type: "terminal", args: ["--login"] },
    { id: "key", name: "API key", type: "agent" },
  ]);
  await runLifecycle(peer.close());
});

test.each([1, 2])("v%i does not probe session status without a capability", async (version) => {
  const { peer, methods } = await open({ protocolVersions: [version] });
  try {
    await rejects(runLifecycle(peer.sessionStatus("existing", AbortSignal.timeout(5000))), {
      code: "unsupported-capability",
    });
    expect(methods()).toEqual(["initialize"]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("v1 reports residency without inventing an idle state", async () => {
  const { peer, methods } = await open({
    agentCapabilities: { sessionCapabilities: { status: {} } },
    sessionStatus: "open",
  });
  try {
    expect(await runLifecycle(peer.sessionStatus("existing", AbortSignal.timeout(5000)))).toEqual({
      status: "open",
    });
    expect(methods()).toEqual(["initialize", "session/status"]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("v2 status retains live background IDs but drops raw metadata and usage", async () => {
  const background = [
    { type: "tool_call" as const, toolCallId: "call" },
    { type: "terminal" as const, terminalId: "term" },
    { type: "subagent" as const, sessionId: "child" },
  ];
  const { peer, methods } = await open({
    protocolVersions: [2],
    v2: {
      capabilities: { session: { status: {} } },
      sessionStatus: {
        status: "open",
        state: {
          state: "idle",
          stopReason: "end_turn",
          background,
          usage: { totalTokens: 15, inputTokens: 10, outputTokens: 5 },
          _meta: { private: true },
        },
      },
    },
  });
  try {
    expect(await runLifecycle(peer.sessionStatus("existing", AbortSignal.timeout(5000)))).toEqual({
      status: "open",
      state: { state: "idle", stopReason: "end_turn", background },
    });
    expect(methods()).toEqual(["initialize", "session/status"]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("Codex refresh recovers a pending account without repeating the quota read or opening a session", async () => {
  const quota = { pools: [{ poolId: "plan", meters: [{ meterId: "primary", usedPercent: 68 }] }] };
  const { peer, methods } = await open(
    { agentCapabilities: { quota: {}, auth: { status: {} } }, quota },
    { ...launch, harness: "codex" },
  );
  const accounts = [{ label: "Plan", email: "owner@example.com", active: true }];
  let pending = true;
  try {
    const result = await runLifecycle(
      readPeerQuota(
        {
          ...peer,
          authStatus: () => {
            if (!pending) return Effect.succeed({ state: "authenticated" as const, accounts });
            pending = false;
            return Effect.succeed({ state: "unknown" as const });
          },
        },
        "C:/agent",
        AbortSignal.timeout(5000),
      ),
    );
    expect(result).toEqual({ ...quota, accounts });
    expect(methods().filter((method) => method === "quota/status")).toHaveLength(1);
    expect(methods()).not.toContain("session/new");
  } finally {
    await runLifecycle(peer.close());
  }
});

test("Claude quota uses a temporary session without prompting and releases it", async () => {
  const quota = { pools: [{ poolId: "plan", meters: [{ meterId: "weekly", usedPercent: 32 }] }] };
  const { peer, methods } = await open({
    agentCapabilities: { quota: {}, sessionCapabilities: { close: {}, delete: {} } },
    quota,
  });
  try {
    expect(await runLifecycle(peer.probeQuota!("C:/agent", AbortSignal.timeout(5000)))).toEqual(
      quota,
    );
    expect(methods()).toEqual([
      "initialize",
      "session/new",
      "quota/status",
      "session/close",
      "session/delete",
    ]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("probeConfigOptions asks session/options when advertised", async () => {
  const { peer, methods } = await open({
    agentCapabilities: { sessionCapabilities: { options: {} } },
    configOptions,
  });
  expect(
    await runLifecycle(peer.probeConfigOptions("C:/agent", AbortSignal.timeout(5000))),
  ).toEqual(flattened);
  expect(methods()).toEqual(["initialize", "session/options"]);
  await runLifecycle(peer.close());
});

test("probeConfigOptions otherwise opens, closes and deletes a throwaway session", async () => {
  const { peer, methods } = await open({
    agentCapabilities: { sessionCapabilities: { close: {}, delete: {} } },
    configOptions,
  });
  expect(
    await runLifecycle(peer.probeConfigOptions("C:/agent", AbortSignal.timeout(5000))),
  ).toEqual(flattened);
  expect(methods()).toEqual(["initialize", "session/new", "session/close", "session/delete"]);
  await runLifecycle(peer.close());
});

test.each([false, true])(
  "temporary discovery falls back to early options only without a response model (present: %s)",
  async (responseHasModel) => {
    const response = responseHasModel
      ? configOptions.map((option) =>
          option.type === "select" ? { ...option, currentValue: "large" } : option,
        )
      : [configOptions[1]!];
    const { peer } = await open({
      configOptions: response,
      newSessionUpdates: [
        { update: { sessionUpdate: "config_option_update", configOptions } },
        {
          sessionId: "another-session",
          update: { sessionUpdate: "config_option_update", configOptions: [] },
        },
      ],
    });
    try {
      expect(
        await runLifecycle(peer.probeConfigOptions("C:/agent", AbortSignal.timeout(5000))),
      ).toEqual(
        responseHasModel
          ? [{ ...flattened[0]!, currentValue: "large" }, flattened[1]!]
          : flattened,
      );
    } finally {
      await runLifecycle(peer.close());
    }
  },
);

test("temporary discovery does not use another session's early model options", async () => {
  const { peer } = await open({
    newSessionUpdates: [
      {
        sessionId: "another-session",
        update: { sessionUpdate: "config_option_update", configOptions },
      },
    ],
  });
  try {
    expect(
      await runLifecycle(peer.probeConfigOptions("C:/agent", AbortSignal.timeout(5000))),
    ).toEqual([]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("probing an agent that needs sign-in fails with the auth-required code", async () => {
  const { peer } = await open({ requireAuth: true });
  await rejects(runLifecycle(peer.probeConfigOptions("C:/agent", AbortSignal.timeout(5000))), {
    code: acpAuthRequired,
  });
  await runLifecycle(peer.close());
});

test("probe cleanup gets its own deadline when the discovery signal is cancelled", async () => {
  const controller = new AbortController();
  const agent = startFakeAgent({
    agentCapabilities: { sessionCapabilities: { close: {}, delete: {} } },
  });
  const driver: ProtocolDriver = {
    version: 1,
    initialize: async (...args) => {
      const outcome = await v1Driver.initialize(...args);
      if (outcome.type !== "ready") return outcome;
      const connection = outcome.connection;
      return {
        type: "ready",
        connection: {
          ...connection,
          newSession: (...setup) =>
            connection
              .newSession(...setup)
              .pipe(Effect.tap(() => Effect.sync(() => controller.abort()))),
          closeSession: (id, signal) => {
            signal.throwIfAborted();
            return connection.closeSession(id, signal);
          },
          deleteSession: (id, signal) => {
            signal.throwIfAborted();
            return connection.deleteSession(id, signal);
          },
        },
      };
    },
  };
  const peer = await runLifecycle(
    openAcpPeerWith(
      launch,
      { cwd: "C:/agent", signal: controller.signal },
      { spawn: () => agent, drivers: [driver], cache: new Map<string, AcpProtocolVersion>() },
    ),
  );
  try {
    await runLifecycle(peer.probeConfigOptions("C:/agent", controller.signal));
    expect(agent.record.calls.map((call) => call.method)).toEqual([
      "initialize",
      "session/new",
      "session/close",
      "session/delete",
    ]);
  } finally {
    await runLifecycle(peer.close());
  }
});

test("authStatus asks auth/status and reads unrecognized states as unknown", async () => {
  const signal = AbortSignal.timeout(5000);
  const { peer, methods } = await open({
    agentCapabilities: { auth: { status: {} }, sessionCapabilities: { options: {} } },
    authMethods: [{ id: "key", name: "API key" }],
    requireAuth: true,
    configOptions,
  });
  expect(peer.capabilities.authStatus).toBe(true);
  expect(await runLifecycle(peer.probeConfigOptions("C:/agent", signal))).toEqual(flattened);
  expect(await runLifecycle(peer.authStatus(signal))).toEqual({ state: "unauthenticated" });
  await runLifecycle(peer.authenticate("key", signal));
  expect(await runLifecycle(peer.authStatus(signal))).toEqual({ state: "authenticated" });
  expect(methods()).toEqual([
    "initialize",
    "session/options",
    "auth/status",
    "authenticate",
    "auth/status",
  ]);
  await runLifecycle(peer.close());

  const future = await open({ agentCapabilities: { auth: { status: {} } }, authState: "_vendor" });
  expect(await runLifecycle(future.peer.authStatus(signal))).toEqual({ state: "unknown" });
  await runLifecycle(future.peer.close());
});

test("authStatus needs the capability", async () => {
  const { peer, methods } = await open({});
  await rejects(runLifecycle(peer.authStatus(AbortSignal.timeout(5000))), {
    code: "unsupported-capability",
  });
  expect(methods()).toEqual(["initialize"]);
  await runLifecycle(peer.close());
});

test("authenticate runs agent methods only, and logout needs the capability", async () => {
  const { peer, agent } = await open({
    authMethods: [
      { id: "login", name: "Log in", type: "terminal" },
      { id: "key", name: "API key" },
    ],
  });
  const signal = AbortSignal.timeout(5000);
  await runLifecycle(peer.authenticate("key", signal));
  expect(agent.record.calls.at(-1)).toEqual({
    method: "authenticate",
    params: { methodId: "key" },
  });
  await rejects(runLifecycle(peer.authenticate("login", signal)), {
    code: "unsupported-capability",
  });
  await rejects(runLifecycle(peer.authenticate("other", signal)), {
    code: "invalid-command",
  });
  await rejects(runLifecycle(peer.logout(signal)), { code: "unsupported-capability" });
  await runLifecycle(peer.close());
});
