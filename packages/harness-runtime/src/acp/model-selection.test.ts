import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../testing/fake-agent.ts";
import type { AcpProtocolVersion } from "./api.ts";
import { createAcpAdapter } from "./test-support.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function modelValue(version: AcpProtocolVersion) {
  return version === 2
    ? { configId: "model-choice", type: "id", value: "large" }
    : { configId: "model-choice", value: "large" };
}

function fixture(
  version: AcpProtocolVersion,
  advertised: boolean,
  overrides: FakeAgentScript = {},
  harness: HarnessKind = "codex",
) {
  const model = {
    name: "Model",
    category: "model",
    type: "select" as const,
    currentValue: "small",
    options: [
      { value: "small", name: "Small" },
      { value: "large", name: "Large" },
    ],
  };
  const script: FakeAgentScript = {
    protocolVersions: [version],
    agentCapabilities: {
      sessionCapabilities: advertised ? { resume: {}, options: {} } : { resume: {} },
    },
    configOptions: [{ ...model, id: "model-choice" }],
    v2: {
      capabilities: { session: advertised ? { options: {} } : {} },
      configOptions: [{ ...model, configId: "model-choice" }],
    },
    ...overrides,
  };
  let agent: FakeAgent;
  return {
    connect(model: string | undefined = "large", resumeId?: string) {
      return createAcpAdapter(
        {
          launch: { harness, command: "fake", args: [], version: "1" },
          prefixChannel: "instructions",
          prefix: "",
          resumeId,
          context: { directory: "C:/agent", model, emit: () => {} },
        },
        {
          spawn: () => (agent = startFakeAgent(script)),
          cache: new Map<string, AcpProtocolVersion>(),
        },
      );
    },
    calls(method: string) {
      return agent.record.calls.filter((call) => call.method === method).map((call) => call.params);
    },
    methods() {
      return agent.record.calls.map((call) => call.method);
    },
  };
}

for (const version of [1, 2] as const) {
  for (const selection of ["default", "small"]) {
    test(`v${version} reports actual usage instead of the ${selection} selection`, async () => {
      const option = {
        name: "Model",
        category: "model",
        type: "select" as const,
        currentValue: selection,
        options: [{ value: selection, name: selection }],
      };
      const f = fixture(version, true, {
        configOptions: [{ ...option, id: "model-choice" }],
        v2: { configOptions: [{ ...option, configId: "model-choice" }] },
        defaultTurn: [{ usage: { used: 100, size: 1000 } }],
        promptMeta: {
          quota: {
            model_usage: [
              { model: "resolved-model", token_count: { inputTokens: 10, outputTokens: 2 } },
            ],
          },
        },
      });
      const adapter = await f.connect("");
      try {
        const result = await adapter.turn(
          { inputIds: ["input"], text: "go" },
          { mode: "interactive" },
        );
        expect(result.usage).toEqual({
          model: "resolved-model",
          modelUsage: [{ model: "resolved-model", inputTokens: 10, outputTokens: 2 }],
          contextUsed: 100,
          contextWindow: 1000,
        });
      } finally {
        await adapter.disconnect();
      }
    });
  }

  test(`v${version} preserves multiple models without falling back to the selection`, async () => {
    const f = fixture(version, true, {
      promptMeta: {
        quota: {
          model_usage: [
            { model: "main", token_count: { totalTokens: 20 } },
            { model: "helper", token_count: { totalTokens: 5 } },
          ],
        },
      },
    });
    const adapter = await f.connect("small");
    try {
      const result = await adapter.turn(
        { inputIds: ["input"], text: "go" },
        { mode: "interactive" },
      );
      expect(result.usage).toEqual({
        modelUsage: [
          { model: "main", totalTokens: 20 },
          { model: "helper", totalTokens: 5 },
        ],
      });
    } finally {
      await adapter.disconnect();
    }
  });

  test(`v${version} leaves an unresolved default unknown`, async () => {
    const option = {
      name: "Model",
      category: "model",
      type: "select" as const,
      currentValue: "default",
      options: [{ value: "default", name: "Default" }],
    };
    const f = fixture(version, true, {
      configOptions: [{ ...option, id: "model-choice" }],
      v2: { configOptions: [{ ...option, configId: "model-choice" }] },
      defaultTurn: [{ usage: { used: 100, size: 1000 } }],
    });
    const adapter = await f.connect("");
    try {
      const result = await adapter.turn(
        { inputIds: ["input"], text: "go" },
        { mode: "interactive" },
      );
      expect(result.usage).toEqual({ contextUsed: 100, contextWindow: 1000 });
    } finally {
      await adapter.disconnect();
    }
  });

  test(`v${version} omits initial configuration when the advertised default matches`, async () => {
    const f = fixture(version, true);
    const adapter = await f.connect("small");
    try {
      expect(f.calls("session/new")).toEqual([{ cwd: "C:/agent", mcpServers: [] }]);
      expect(f.calls("session/set_config_option")).toHaveLength(0);
      const result = await adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
      expect(result.usage).toMatchObject({ model: "small" });
    } finally {
      await adapter.disconnect();
    }
  });

  for (const resumeId of [undefined, "saved-session"]) {
    test(`v${version} keeps the confirmed model without a write on ${resumeId ? "resume" : "new"}`, async () => {
      const f = fixture(version, !!resumeId);
      const adapter = await f.connect("small", resumeId);
      try {
        const result = await adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
        expect(result.usage).toMatchObject({ model: "small" });
        expect(f.calls("session/set_config_option")).toHaveLength(0);
        expect(f.calls("session/options")).toHaveLength(0);
      } finally {
        await adapter.disconnect();
      }
    });
  }

  test(`v${version} selects a model at creation when session options are advertised`, async () => {
    const f = fixture(version, true);
    const adapter = await f.connect();
    try {
      expect(f.calls("session/options")).toEqual([{ cwd: "C:/agent" }]);
      expect(f.calls("session/new")).toEqual([
        {
          cwd: "C:/agent",
          mcpServers: [],
          configOptions: [modelValue(version)],
        },
      ]);
      expect(f.calls("session/set_config_option")).toEqual([]);
    } finally {
      await adapter.disconnect();
    }
  });

  test(`v${version} applies the fallback model before the first prompt`, async () => {
    const f = fixture(version, false);
    const adapter = await f.connect();
    try {
      expect(f.calls("session/options")).toEqual([]);
      expect(f.calls("session/new")).toEqual([{ cwd: "C:/agent", mcpServers: [] }]);
      expect(f.calls("session/set_config_option")).toEqual([
        {
          sessionId: "fake-session-1",
          ...modelValue(version),
        },
      ]);
      await adapter.turn({ inputIds: ["input"], text: "go" }, { mode: "interactive" });
      expect(f.calls("session/prompt")).toHaveLength(1);
      expect(f.methods().indexOf("session/set_config_option")).toBeLessThan(
        f.methods().indexOf("session/prompt"),
      );
    } finally {
      await adapter.disconnect();
    }
  });

  test(`v${version} rejects an unavailable pre-session model without creating a session`, async () => {
    const f = fixture(version, true);
    await rejects(f.connect("removed"), { code: "invalid-model" });
    expect(f.calls("session/new")).toEqual([]);
    expect(f.calls("session/prompt")).toEqual([]);
  });

  for (const advertised of [false, true]) {
    test(`v${version} rejects an unconfirmed ${advertised ? "initial" : "fallback"} selection`, async () => {
      const f = fixture(version, advertised, { ignoreConfigChanges: true });
      await rejects(f.connect(), { code: "invalid-model" });
      expect(f.calls("session/prompt")).toEqual([]);
    });
  }

  test(`v${version} keeps post-resume selection even when session options are advertised`, async () => {
    const f = fixture(version, true);
    const adapter = await f.connect("large", "saved-session");
    try {
      expect(f.calls("session/options")).toEqual([]);
      expect(f.calls("session/new")).toEqual([]);
      expect(f.calls("session/set_config_option")).toEqual([
        {
          sessionId: "saved-session",
          ...modelValue(version),
        },
      ]);
    } finally {
      await adapter.disconnect();
    }
  });

  test(`v${version} leaves the native default when no model is selected`, async () => {
    const f = fixture(version, true);
    const adapter = await f.connect("");
    try {
      const result = await adapter.turn(
        { inputIds: ["input"], text: "go" },
        { mode: "interactive" },
      );
      expect(result.usage).toMatchObject({ model: "small" });
      expect(f.calls("session/options")).toEqual([]);
      expect(f.calls("session/new")).toEqual([{ cwd: "C:/agent", mcpServers: [] }]);
      expect(f.calls("session/set_config_option")).toEqual([]);
    } finally {
      await adapter.disconnect();
    }
  });

  for (const resumeId of [undefined, "saved-codex-session"]) {
    test(`v${version} switches Codex mode from agent (auto_review) to workspace-write on ${resumeId ? "resume" : "new"}`, async () => {
      const modeOption = {
        name: "Mode",
        category: "mode",
        type: "select" as const,
        currentValue: "agent",
        options: [
          { value: "read-only", name: "Read-only" },
          { value: "workspace-write", name: "Workspace access" },
          { value: "agent", name: "Auto review" },
        ],
      };
      const f = fixture(version, false, {
        configOptions: [{ ...modeOption, id: "mode" }],
        v2: { configOptions: [{ ...modeOption, configId: "mode" }] },
      });
      const adapter = await f.connect("", resumeId);
      try {
        expect(f.calls("session/set_config_option")).toEqual([
          {
            sessionId: resumeId ?? "fake-session-1",
            ...(version === 2
              ? { configId: "mode", type: "id", value: "workspace-write" }
              : { configId: "mode", value: "workspace-write" }),
          },
        ]);
      } finally {
        await adapter.disconnect();
      }
    });
  }

  for (const harness of ["claude", "opencode", "antigravity"] as const) {
    test(`v${version} leaves ${harness} mode unchanged even when workspace-write is offered`, async () => {
      const modeOption = {
        name: "Mode",
        category: "mode",
        type: "select" as const,
        currentValue: "agent",
        options: [
          { value: "agent", name: "Agent" },
          { value: "workspace-write", name: "Workspace access" },
        ],
      };
      const f = fixture(
        version,
        false,
        {
          configOptions: [{ ...modeOption, id: "mode" }],
          v2: { configOptions: [{ ...modeOption, configId: "mode" }] },
        },
        harness,
      );
      const adapter = await f.connect("");
      try {
        expect(f.calls("session/set_config_option")).toEqual([]);
      } finally {
        await adapter.disconnect();
      }
    });
  }

  for (const currentValue of ["read-only", "workspace-write", "agent"]) {
    test(`v${version} skips the Codex mode write when ${currentValue} has no eligible transition`, async () => {
      const modeOption = {
        name: "Mode",
        category: "mode",
        type: "select" as const,
        currentValue,
        options:
          currentValue === "agent"
            ? [{ value: "agent", name: "Agent" }]
            : [
                { value: "read-only", name: "Read-only" },
                { value: "workspace-write", name: "Workspace access" },
              ],
      };
      const f = fixture(version, false, {
        configOptions: [{ ...modeOption, id: "mode" }],
        v2: { configOptions: [{ ...modeOption, configId: "mode" }] },
      });
      const adapter = await f.connect("");
      try {
        expect(f.calls("session/set_config_option")).toEqual([]);
      } finally {
        await adapter.disconnect();
      }
    });
  }
}
