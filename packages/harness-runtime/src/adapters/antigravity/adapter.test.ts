import { open } from "../../acp/adapter-test-support.ts";
import type { AcpLaunch } from "../../acp/api.ts";
import { acpManifest } from "../../acp/detect/manifest.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const launch: AcpLaunch = {
  harness: "antigravity",
  command: "agy",
  args: ["acp"],
  version: "1.6.0",
};
const prefixChannel = acpManifest.antigravity.prefixChannel;
const prefix = "# Policy\n\nPreserve whitespace.\n";
const extension = { antigravity: { systemPrompt: { append: true } } };
const agentInfo = { name: "Antigravity ACP Server", version: "1.6.0" };

test.each(["new", "resume", "load"] as const)(
  "Antigravity sends the managed prefix only on new/resume (session/%s)",
  async (method) => {
    const resumeId = method === "new" ? undefined : "saved-session";
    const f = await open(
      {
        agentInfo,
        agentCapabilities: {
          loadSession: true,
          mcpCapabilities: { http: true },
          sessionCapabilities: {
            additionalDirectories: {},
            close: {},
            ...(method !== "load" && { resume: {} }),
          },
          _meta: extension,
        },
      },
      { launch, prefixChannel, prefix, resumeId },
      {
        directory: "C:/workspace",
        managedDirectory: "C:/agent",
        sessionTitle: "Agent",
        mcpServers: [
          { name: "web", transport: "http", url: "https://mcp.example.com/", headers: {} },
        ],
      },
    );
    try {
      expect(f.calls(`session/${method}`)).toEqual([
        {
          ...(resumeId && { sessionId: resumeId }),
          cwd: "C:/workspace",
          additionalDirectories: ["C:/agent"],
          mcpServers: [{ type: "http", name: "web", url: "https://mcp.example.com/", headers: [] }],
          ...(method !== "load" && {
            _meta: { antigravity: { systemPrompt: { append: prefix } } },
          }),
        },
      ]);
      expect(f.calls("session/set_title")).toEqual([]);
      expect(f.adapter.capabilities.steer).toBe(true);
      if (method === "load") expect(f.events).toEqual([]);
    } finally {
      await f.adapter.disconnect();
    }
    expect(f.calls("session/close")).toEqual([{ sessionId: resumeId ?? "fake-session-1" }]);
  },
);

test.each([
  { name: agentInfo.name, appendExtension: false },
  { name: "Other ACP Server", appendExtension: true },
])(
  "session/load preserves prompt delivery for $name (extension=$appendExtension)",
  async (peer) => {
    const f = await open(
      {
        agentInfo: { ...agentInfo, name: peer.name },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { systemPrompt: {} },
          ...(peer.appendExtension && { _meta: extension }),
        },
      },
      { launch, prefixChannel, prefix, resumeId: "saved-session" },
    );
    try {
      expect(f.calls("session/load")).toEqual([
        {
          sessionId: "saved-session",
          cwd: "C:/agent",
          mcpServers: [],
          ...(peer.appendExtension
            ? { _meta: { antigravity: { systemPrompt: { append: prefix } } } }
            : { systemPrompt: { mode: "append", content: [{ type: "text", text: prefix }] } }),
        },
      ]);
    } finally {
      await f.adapter.disconnect();
    }
  },
);

test("Antigravity cannot open a managed session without advertised prompt support", async () => {
  await rejects(
    open(
      {
        agentCapabilities: {
          _meta: { antigravity: { systemPrompt: { append: false } } },
        },
      },
      { launch, prefixChannel, prefix },
    ),
    { code: "unsupported-capability" },
  );
});

test("Antigravity confirms a steer and aggregates both prompt responses in one turn", async () => {
  const f = await open(
    {
      agentInfo,
      turns: {
        first: [
          { waitForRelease: true },
          { text: "Initial reply" },
          { usage: { used: 20, size: 100 } },
          { waitForRelease: true },
        ],
        second: [
          { text: "Follow-up" },
          { usage: { used: 35, size: 100 } },
          { waitForRelease: true },
        ],
      },
      promptUsage: {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 16,
        cachedReadTokens: 2,
        thoughtTokens: 1,
      },
    },
    { launch },
  );
  try {
    expect(f.adapter.capabilities).toMatchObject({ steer: true, steerEvidence: true });
    const turn = f.adapter.turn({ inputIds: ["first"], text: "first" }, { mode: "interactive" });
    await f.agent.until((record) => record.waits.length === 1);
    const input = { inputId: "second", text: "second", submissionId: "turn:1:second" };
    await Promise.all([f.adapter.steer!(input), f.adapter.steer!(input)]);
    expect(f.calls("session/prompt")).toHaveLength(1);
    f.agent.release();
    await f.agent.until((record) => record.waits.length === 3);
    expect(f.events.filter(({ body }) => body.type === "input.consumed")).toEqual([]);
    f.agent.release();
    const result = await turn;
    expect(result).toMatchObject({
      status: "completed",
      consumedInputIds: ["first", "second"],
      usage: {
        inputTokens: 24,
        outputTokens: 8,
        totalTokens: 32,
        cachedInputTokens: 4,
        reasoningTokens: 2,
        contextUsed: 35,
        contextWindow: 100,
      },
    });
    expect(f.events.filter(({ body }) => body.type === "input.consumed")).toEqual([
      { body: { type: "input.consumed", inputId: "second" }, scope: "turn" },
    ]);
    expect(f.events.flatMap(({ body }) => (body.type === "text" ? [body.text] : []))).toEqual([
      "Initial reply",
      "Follow-up",
    ]);
    expect(f.calls("session/prompt")).toEqual(
      ["first", "second"].map((text) => ({
        sessionId: "fake-session-1",
        prompt: [{ type: "text", text }],
      })),
    );
    expect(f.calls("_session/steering")).toEqual([]);
  } finally {
    f.agent.release();
    await f.adapter.disconnect();
  }
});

test("an unannounced Antigravity child cannot request permissions as its parent", async () => {
  const f = await open(
    {
      agentInfo,
      defaultTurn: [{ permission: { toolCallId: "0d65d125-5783-4664-bdd7-442f9752b990:tool" } }],
    },
    { launch },
  );
  try {
    await f.adapter.turn({ inputIds: ["first"], text: "first" }, { mode: "interactive" });
    expect(f.agent.record.permissions).toEqual([
      { outcome: { outcome: "selected", optionId: "reject" } },
    ]);
    expect(f.events.some(({ body }) => body.type === "request.opened")).toBe(false);
  } finally {
    await f.adapter.disconnect();
  }
});

test("Antigravity Stop leaves an in-flight steer unconfirmed", async () => {
  const f = await open(
    { agentInfo, defaultTurn: [{ text: "Working" }, { waitForRelease: true }] },
    { launch },
  );
  try {
    const turn = f.adapter.turn({ inputIds: ["first"], text: "first" }, { mode: "interactive" });
    await f.agent.until((record) => record.waits.length === 1);
    await f.adapter.steer!({ inputId: "second", text: "second" });
    await f.agent.until((record) => record.waits.length === 2);
    await f.adapter.interrupt();
    await f.agent.until((record) => record.calls.some(({ method }) => method === "session/cancel"));
    expect(await turn).toMatchObject({ status: "interrupted", consumedInputIds: ["first"] });
    expect(f.events.filter(({ body }) => body.type === "input.consumed")).toEqual([]);
    expect(f.calls("session/cancel")).toEqual([{ sessionId: "fake-session-1" }]);
  } finally {
    f.agent.release();
    await f.adapter.disconnect();
  }
});

test("Antigravity reports a rejected steer after acknowledgement without consuming it", async () => {
  const f = await open(
    {
      agentInfo,
      turns: { first: [{ text: "Working" }, { waitForRelease: true }], second: [] },
      promptQuotaFailure: {},
    },
    { launch },
  );
  try {
    const turn = f.adapter.turn({ inputIds: ["first"], text: "first" }, { mode: "interactive" });
    await f.agent.until((record) => record.waits.length === 1);
    const failed = f.next("error");
    await f.adapter.steer!({ inputId: "second", text: "second" });
    expect(await failed).toMatchObject({ type: "error", code: "native-request" });
    f.agent.release();
    expect(await turn).toMatchObject({ status: "failed" });
    expect(f.events.filter(({ body }) => body.type === "input.consumed")).toEqual([]);
  } finally {
    f.agent.release();
    await f.adapter.disconnect();
  }
});
