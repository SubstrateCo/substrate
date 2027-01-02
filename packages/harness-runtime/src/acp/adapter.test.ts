import type { JsonObject } from "@substrate/contracts/harness-runtime";

import { createStartupMcp, type McpLease } from "../mcp/mcp.ts";
import { runLifecycle } from "../native.ts";
import { testToolProvider } from "../testing/tool-provider.ts";
import { launch, open } from "./adapter-test-support.ts";
import { acpAuthRequired, type AcpProtocolVersion } from "./api.ts";
import { createAcpAdapter } from "./test-support.ts";
import { v1Driver } from "./v1/driver.ts";
import { v2Driver } from "./v2/driver.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";

const lease: McpLease = {
  server: "substrate",
  http: () => Effect.succeed({ url: "http://127.0.0.1:1234/mcp", token: "session-secret" }),
  organizationId: "org-a",
  agentId: "agent-a",
  sessionId: "session-a",
  bind: () => {},
  unbind: () => {},
  revoke: () => {},
};

const httpMcp = { mcpCapabilities: { http: true } };

test("native ACP open locks become a safe code, but generic SQL failures do not", async () => {
  for (const resumeId of [undefined, "native-1"]) {
    for (const [message, code] of [
      ["SQLITE_BUSY: private database path", "native-database-locked"],
      ["database table is locked: private table", "native-database-locked"],
      ["Failed to execute statement", "native-request"],
    ] as const) {
      await rejects(
        open({ protocolVersions: [2], v2: { openError: { code: -32603, message } } }, { resumeId }),
        (error: Error & { code?: string }) => {
          expect(error.code).toBe(code);
          if (code === "native-database-locked")
            expect(error.message).toBe("The native runtime database is locked.");
          return true;
        },
      );
    }
  }
});

test("ACP titles are set only for new sessions on peers that advertise title support", async () => {
  for (const version of [1, 2] as const) {
    for (const supported of [true, false]) {
      for (const resumeId of [undefined, "native-1"]) {
        const f = await open(
          {
            protocolVersions: [version],
            agentCapabilities: {
              sessionCapabilities: { resume: {}, title: supported ? {} : undefined },
            },
            v2: { capabilities: { session: supported ? { title: {} } : {} } },
          },
          { resumeId },
          { sessionTitle: "Acme · Research Assistant" },
        );
        try {
          expect(f.calls("session/set_title")).toEqual(
            supported && !resumeId
              ? [{ sessionId: f.adapter.nativeSessionId, title: "Acme · Research Assistant" }]
              : [],
          );
        } finally {
          await f.adapter.disconnect();
        }
      }
    }
  }
});

test("a rejected cosmetic title does not prevent a native session from opening", async () => {
  const f = await open(
    { agentCapabilities: { sessionCapabilities: { title: {} } }, rejectTitle: true },
    {},
    { sessionTitle: "Acme · Research Assistant" },
  );
  try {
    expect(f.adapter.nativeSessionId).toBeTruthy();
    expect(f.calls("session/set_title")).toHaveLength(1);
    const result = await f.adapter.turn(
      { inputIds: ["hello"], text: "Hello" },
      { mode: "interactive" },
    );
    expect(result.status).toBe("completed");
  } finally {
    await f.adapter.disconnect();
  }
});

test("session setup passes the lease, user MCP servers and the system prompt on every setup", async () => {
  const f = await open(
    {
      agentCapabilities: { ...httpMcp, sessionCapabilities: { systemPrompt: {}, resume: {} } },
    },
    { prefixChannel: "systemPrompt", prefix: "managed prefix", resumeId: "native-1" },
    {
      lease,
      mcpServers: [
        {
          name: "files",
          transport: "stdio",
          command: "C:/bin/files.exe",
          args: [],
          environment: { ROOT: "C:/data" },
        },
        { name: "web", transport: "http", url: "https://mcp.example.com/", headers: {} },
      ],
    },
  );
  expect(f.calls("session/resume")).toEqual([
    {
      sessionId: "native-1",
      cwd: "C:/agent",
      mcpServers: [
        {
          type: "http",
          name: "substrate",
          url: "http://127.0.0.1:1234/mcp",
          headers: [{ name: "Authorization", value: "Bearer session-secret" }],
        },
        {
          name: "files",
          command: "C:/bin/files.exe",
          args: [],
          env: [{ name: "ROOT", value: "C:/data" }],
        },
        { type: "http", name: "web", url: "https://mcp.example.com/", headers: [] },
      ],
      systemPrompt: { mode: "append", content: [{ type: "text", text: "managed prefix" }] },
    },
  ]);
  expect(f.adapter.nativeSessionId).toBe("native-1");
  await f.adapter.disconnect();
});

test("a connection over a transport the agent lacks is left out with a notice", async () => {
  const f = await open(
    { agentCapabilities: { mcpCapabilities: { http: true, sse: false } } },
    {},
    {
      mcpServers: [
        { name: "legacy", transport: "sse", url: "https://old.example/sse", headers: {} },
        {
          name: "proxied",
          transport: "http",
          url: "http://127.0.0.1:9/r/route",
          headers: { Authorization: "Bearer route-token" },
        },
      ],
    },
  );
  expect(f.calls("session/new")).toEqual([
    {
      cwd: "C:/agent",
      mcpServers: [
        {
          type: "http",
          name: "proxied",
          url: "http://127.0.0.1:9/r/route",
          headers: [{ name: "Authorization", value: "Bearer route-token" }],
        },
      ],
    },
  ]);
  expect(f.events).toContainEqual({
    body: expect.objectContaining({ type: "error", code: "mcp-unsupported" }),
    scope: "session",
  });
  await f.adapter.disconnect();
});

test("an agent that advertises SSE gets SSE connections", async () => {
  const f = await open(
    { agentCapabilities: { mcpCapabilities: { sse: true } } },
    {},
    {
      mcpServers: [
        { name: "legacy", transport: "sse", url: "https://old.example/sse", headers: {} },
      ],
    },
  );
  expect(f.calls("session/new")).toEqual([
    {
      cwd: "C:/agent",
      mcpServers: [{ type: "sse", name: "legacy", url: "https://old.example/sse", headers: [] }],
    },
  ]);
  await f.adapter.disconnect();
});

test("v2 leaves out stdio MCP servers when the agent does not advertise stdio", async () => {
  const f = await open(
    { protocolVersions: [2], v2: { capabilities: { session: { mcp: { http: {} } } } } },
    {},
    {
      mcpServers: [
        { name: "files", transport: "stdio", command: "files", args: [], environment: {} },
      ],
    },
  );
  try {
    expect(f.calls("session/new")).toEqual([{ cwd: "C:/agent", mcpServers: [] }]);
    expect(f.events).toContainEqual({
      body: expect.objectContaining({ type: "error", code: "mcp-unsupported" }),
      scope: "session",
    });
  } finally {
    await f.adapter.disconnect();
  }
});

test("an empty v2 command list completes readiness without waiting for another update", async () => {
  const entries: { event: string; fields: Record<string, string | number | boolean | null> }[] = [];
  const f = await open(
    { protocolVersions: [2] },
    { log: (event, fields) => entries.push({ event, fields }) },
  );
  try {
    expect(f.adapter.capabilities.compact).toBe(false);
    expect(entries.some((entry) => entry.event === "acp.session.waiting")).toBe(false);
    expect(entries).toContainEqual({
      event: "acp.session.ready",
      fields: expect.objectContaining({ commandsReceived: true, commandCount: 0 }),
    });
  } finally {
    await f.adapter.disconnect();
  }
});

test("the instructions channel sends no system prompt", async () => {
  const f = await open(
    { agentCapabilities: { sessionCapabilities: { systemPrompt: {} } } },
    { prefixChannel: "instructions", prefix: "managed prefix" },
  );
  expect(f.calls("session/new")).toEqual([{ cwd: "C:/agent", mcpServers: [] }]);
  await f.adapter.disconnect();
});

test("a session in another folder adds its own folder as an extra root", async () => {
  const f = await open(
    { agentCapabilities: { sessionCapabilities: { additionalDirectories: {} } } },
    {},
    { directory: "C:/project", managedDirectory: "C:/agent" },
  );
  expect(f.calls("session/new")).toEqual([
    { cwd: "C:/project", additionalDirectories: ["C:/agent"], mcpServers: [] },
  ]);
  await f.adapter.disconnect();
});

test("setup fails as unsupported when the agent lacks a required capability", async () => {
  await rejects(open({}, {}, { directory: "C:/project", managedDirectory: "C:/agent" }), {
    code: "unsupported-capability",
  });
  await rejects(open({}, { prefixChannel: "systemPrompt", prefix: "p" }), {
    code: "unsupported-capability",
  });
  await rejects(open({}, {}, { lease }), { code: "unsupported-capability" });
  await rejects(open({}, { resumeId: "native-1" }), {
    code: "unsupported-capability",
  });
});

test("session/load is the resume fallback, and its replayed history is not emitted", async () => {
  const f = await open({ agentCapabilities: { loadSession: true } }, { resumeId: "native-1" });
  expect(f.calls("session/load")).toHaveLength(1);
  expect(f.events).toEqual([]);
  await f.adapter.disconnect();
});

test("auth_required during setup is a native-auth-required error", async () => {
  await rejects(open({ requireAuth: true }), { code: acpAuthRequired });
});

test("the model is set on the config option whose category is model", async () => {
  const configOptions = [
    {
      id: "model-choice",
      name: "Model",
      category: "model",
      type: "select" as const,
      currentValue: "small",
      options: [
        { group: "fast", name: "Fast", options: [{ value: "small", name: "Small" }] },
        { group: "smart", name: "Smart", options: [{ value: "large", name: "Large" }] },
      ],
    },
  ];
  const f = await open({ configOptions }, {}, { model: "large" });
  expect(f.calls("session/set_config_option")).toEqual([
    { sessionId: "fake-session-1", configId: "model-choice", value: "large" },
  ]);
  await f.adapter.disconnect();
  await rejects(open({ configOptions }, {}, { model: "missing" }), {
    code: "invalid-model",
  });
});

test("a turn emits whole text messages, labelled tool items and usage", async () => {
  const f = await open({
    promptUsage: {
      totalTokens: 38,
      inputTokens: 20,
      outputTokens: 10,
      cachedReadTokens: 5,
      cachedWriteTokens: 3,
      thoughtTokens: 2,
    },
    defaultTurn: [
      { text: "Hello ", messageId: "m1" },
      { text: "world", messageId: "m1" },
      { text: "Second", messageId: "m2" },
      {
        tool: {
          id: "t1",
          title: "Read file",
          name: "Read",
          rawInput: { file_path: "C:/a/README.md" },
        },
      },
      { toolDone: { id: "t1", status: "completed" } },
      { usage: { used: 500, size: 1000 } },
      { text: "Done" },
    ],
  });
  const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  expect(
    f.events.map((event) => event.body).filter((body) => body.type !== "item.updated"),
  ).toEqual([
    { type: "text", text: "Hello world" },
    { type: "text", text: "Second" },
    { type: "item.started", itemId: "t1", itemType: "tool", title: "Read · README.md" },
    { type: "item.completed", itemId: "t1", status: "completed" },
    { type: "usage.updated", usage: { contextUsed: 500, contextWindow: 1000 } },
    { type: "text", text: "Done" },
  ]);
  expect(f.events.every((event) => event.scope === "turn")).toBe(true);
  expect(result).toEqual({
    status: "completed",
    consumedInputIds: ["a"],
    usage: {
      totalTokens: 38,
      inputTokens: 28,
      outputTokens: 10,
      cachedInputTokens: 5,
      cachedWriteTokens: 3,
      reasoningTokens: 2,
      contextUsed: 500,
      contextWindow: 1000,
    },
  });
  await f.adapter.disconnect();
});

test.each([1, 2])(
  "late ACP text keeps a known prior message out of the next turn (v%i)",
  async (version) => {
    const f = await open({
      protocolVersions: [version],
      turns: {
        A: [
          { text: "First", messageId: "a1" },
          { text: " answer", messageId: "a1" },
          { text: "Other", messageId: "a2" },
        ],
        B: [
          { text: "Late first", messageId: "a1" },
          { text: "Current ", messageId: "b1" },
          { text: "answer", messageId: "b1" },
          { text: "Late other", messageId: "a2" },
          ...(version === 2 ? [{ text: " updated", messageId: "a1" }] : [{ text: "No ID" }]),
        ],
      },
    });
    try {
      await f.adapter.turn({ inputIds: ["a"], text: "A" }, { mode: "interactive" });
      f.events.length = 0;
      await f.adapter.turn({ inputIds: ["b"], text: "B" }, { mode: "interactive" });
      expect(f.events.filter(({ body }) => body.type === "text")).toEqual([
        { body: { type: "text", text: "Late first" }, scope: "session" },
        { body: { type: "text", text: "Current answer" }, scope: "turn" },
        { body: { type: "text", text: "Late other" }, scope: "session" },
        version === 2
          ? { body: { type: "text", text: " updated" }, scope: "session" }
          : { body: { type: "text", text: "No ID" }, scope: "turn" },
      ]);
    } finally {
      await f.adapter.disconnect();
    }
  },
);

test("v1 keeps parent output after foreground completion in the delegated turn", async () => {
  const f = await open({
    protocolVersions: [1],
    defaultTurn: [
      {
        v1Update: {
          sessionUpdate: "subagent_update",
          sessionId: "child",
          state: { state: "running" },
        },
      },
      { v1Update: { sessionUpdate: "subagent_update", sessionId: "child", title: "Research" } },
    ],
    afterPrompt: [
      {
        sessionUpdate: "subagent_update",
        sessionId: "child",
        state: { state: "idle", stopReason: "end_turn" },
      },
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Report ready" } },
    ],
  });
  try {
    const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    expect(f.events).toContainEqual({
      body: { type: "text", text: "Report ready" },
      scope: "turn",
    });
    expect(result.status).toBe("completed");
    expect(f.calls("initialize").at(-1)).toMatchObject({ clientCapabilities: { subagents: {} } });
  } finally {
    await f.adapter.disconnect();
  }
});

test("OpenCode v1 child status keeps the parent turn live without publishing child text", async () => {
  const child = (event: JsonObject) => ({
    method: "opencode/session/child_update",
    params: {
      rootSessionId: "fake-session-1",
      parentSessionId: "fake-session-1",
      childSessionId: "child",
      depth: 1,
      ...event,
    },
  });
  const f = await open(
    {
      protocolVersions: [1],
      agentInfo: { name: "OpenCode", version: "2.4.3" },
      agentCapabilities: { _meta: { "opencode/child-session-updates": true } },
      defaultTurn: [
        {
          v1Update: child({
            rootSessionId: "other",
            childSessionId: "foreign",
            type: "status",
            status: "running",
          }),
        },
        { v1Update: child({ type: "status", status: "created" }) },
        { v1Update: child({ type: "status", status: "running" }) },
        {
          v1Update: child({
            type: "update",
            update: { sessionUpdate: "tool_call", toolCallId: "child:read", status: "completed" },
          }),
        },
        { v1Update: child({ childSessionId: "second", type: "status", status: "running" }) },
      ],
      afterPrompt: [
        child({
          type: "update",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Child notes" },
          },
        }),
        child({ type: "status", status: "completed" }),
        child({ childSessionId: "second", type: "status", status: "failed" }),
        { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Final report" } },
      ],
    },
    { launch: { ...launch, harness: "opencode" } },
  );
  try {
    const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    expect(f.events).toContainEqual({
      body: { type: "item.completed", itemId: "child:read", status: "completed" },
      scope: "turn",
    });
    expect(f.events.filter(({ body }) => body.type === "text")).toEqual([
      { body: { type: "text", text: "Final report" }, scope: "turn" },
    ]);
    expect(result.status).toBe("completed");
    expect(f.calls("initialize").at(-1)).toMatchObject({
      clientCapabilities: { _meta: { "opencode/child-session-updates": true } },
    });
  } finally {
    await f.adapter.disconnect();
  }
});

test("v1 can interrupt a parent waiting on an active child after its prompt returned", async () => {
  const f = await open({
    protocolVersions: [1],
    defaultTurn: [
      {
        v1Update: {
          sessionUpdate: "subagent_update",
          sessionId: "child",
          state: { state: "running" },
        },
      },
    ],
    afterPrompt: [{ sessionUpdate: "notice", severity: "info", title: "Waiting" }],
  });
  try {
    const waiting = f.next("notice");
    const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    await waiting;
    await f.adapter.interrupt();
    expect(await done).toMatchObject({ status: "interrupted" });
    await f.adapter.closed;
    await rejects(f.adapter.turn({ inputIds: ["b"], text: "next" }, { mode: "interactive" }), {
      code: "disconnected",
    });
  } finally {
    await f.adapter.disconnect();
  }
});

test("v2 interrupt after foreground idle does not report delegated work as completed", async () => {
  let revoked = false;
  const f = await open(
    {
      protocolVersions: [2],
      defaultTurn: [
        {
          state: {
            state: "idle",
            stopReason: "end_turn",
            background: [{ type: "subagent", sessionId: "child" }],
          },
        },
        { waitForRelease: true },
      ],
    },
    {},
    {
      lease: {
        ...lease,
        revoke: () => {
          revoked = true;
        },
      },
    },
  );
  try {
    const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    await f.agent.until((record) => record.waits.includes("waitForRelease"));
    await f.adapter.interrupt();
    expect(await done).toMatchObject({ status: "interrupted" });
    expect(revoked).toBe(true);
    await f.adapter.closed;
    await rejects(f.adapter.turn({ inputIds: ["b"], text: "next" }, { mode: "interactive" }), {
      code: "disconnected",
    });
  } finally {
    await f.adapter.disconnect();
  }
});

test("a turn the agent ends early fails with its stop reason, not as completed", async () => {
  const ended = [
    ["refusal", "The model provider refused this request."],
    ["max_tokens", "The model reached its output limit before it finished."],
    ["max_turn_requests", "The agent reached its request limit before it finished."],
  ] as const;
  for (const protocolVersions of [[1], [2]])
    for (const [stopReason, error] of ended) {
      const f = await open({ protocolVersions, stopReason, defaultTurn: [{ text: "Partial" }] });
      const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "unattended" });
      expect(result).toEqual({ status: "failed", stopReason, error, consumedInputIds: ["a"] });
      await f.adapter.disconnect();
    }
});

test("agent notices reach the host with their severity", async () => {
  for (const protocolVersions of [[1], [2]]) {
    const f = await open({
      protocolVersions,
      defaultTurn: [
        { text: "Working" },
        {
          notice: {
            severity: "warning",
            title: "Model fallback",
            description: "The request was retried on another model.",
          },
        },
        { notice: { severity: "custom", title: "Indexed the workspace" } },
      ],
    });
    await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    expect(f.events.map((event) => event.body)).toEqual([
      { type: "text", text: "Working" },
      {
        type: "notice",
        severity: "warning",
        message: "Model fallback: The request was retried on another model.",
      },
      { type: "notice", severity: "info", message: "Indexed the workspace" },
    ]);
    await f.adapter.disconnect();
  }
});

test("late ACP tool details improve the label and expose only a short result", async () => {
  const f = await open({
    protocolVersions: [2],
    defaultTurn: [
      { toolUpdate: { toolCallId: "t", title: "Tool", kind: "read", status: "pending" } },
      {
        toolUpdate: {
          toolCallId: "t",
          rawInput: { path: "/project/config.ts" },
          status: "in_progress",
        },
      },
      {
        toolUpdate: {
          toolCallId: "t",
          status: "cancelled",
          content: [
            {
              type: "content",
              content: { type: "text", text: "Access was denied.\n\nFull diagnostic output." },
            },
          ],
          rawOutput: { diagnostics: "not part of the transcript" },
        },
      },
    ],
  });
  try {
    await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    const updates = f.events
      .map((event) => event.body)
      .filter((body) => body.type === "item.updated");
    expect(updates[0]).toMatchObject({ title: "Read", status: "pending" });
    expect(updates[1]).toMatchObject({ title: "Read · config.ts", status: "in_progress" });
    expect(updates[2]).toEqual({
      type: "item.updated",
      itemId: "t",
      itemType: "read",
      title: "Read · config.ts",
      status: "cancelled",
      summary: "Access was denied.",
    });
    expect(f.events.map((event) => event.body)).toContainEqual({
      type: "item.completed",
      itemId: "t",
      status: "cancelled",
    });
  } finally {
    await f.adapter.disconnect();
  }
});

test("ACP tool updates that change nothing shown emit no item update", async () => {
  const output = {
    toolCallId: "t",
    content: [{ type: "content" as const, content: { type: "text" as const, text: "Line" } }],
  };
  const f = await open({
    protocolVersions: [2],
    defaultTurn: [
      { toolUpdate: { toolCallId: "t", title: "Tool", kind: "read", status: "in_progress" } },
      { toolUpdate: { toolCallId: "t", status: "in_progress" } },
      { toolUpdate: { toolCallId: "t", status: "in_progress" } },
      { toolUpdate: output },
      { toolUpdate: output },
      { toolUpdate: { toolCallId: "t", status: "completed" } },
    ],
  });
  try {
    await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    const updates = f.events
      .map((event) => event.body)
      .filter((body) => body.type === "item.updated");
    expect(updates).toEqual([
      { type: "item.updated", itemId: "t", itemType: "read", title: "Read", status: "in_progress" },
      { type: "item.updated", itemId: "t", itemType: "read", title: "Read", summary: "Line" },
      { type: "item.updated", itemId: "t", itemType: "read", title: "Read", status: "completed" },
    ]);
  } finally {
    await f.adapter.disconnect();
  }
});

test.each([1, 2])("v%i Antigravity allows only the leased MCP server once", async (version) => {
  const { provider } = testToolProvider();
  const host = await runLifecycle(
    createStartupMcp({
      ...provider,
      server: { ...provider.server, name: lease.server },
      discovery: { search: "search", execute: "execute", direct: [] },
    }),
  );
  const session = host.issue({
    organizationId: lease.organizationId,
    agentId: lease.agentId,
    sessionId: lease.sessionId,
    tools: ["list_projects"],
    folder: "C:/agent",
  });
  const mcp = (server: string, tool: string, rawInput: JsonObject) => ({
    permission: {
      toolCallId: `call_${server}_${tool}`,
      title: `Run mcp_${server}_${tool}`,
      rawInput,
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" as const },
        { optionId: "deny", name: "Reject", kind: "reject_once" as const },
      ],
    },
  });
  const f = await open(
    {
      protocolVersions: [version],
      agentCapabilities: httpMcp,
      v2: { capabilities: { session: { mcp: { http: {} } } } },
      defaultTurn: [
        mcp(lease.server, "search", { name: "list_projects" }),
        mcp(lease.server, "execute", { name: "list_projects", input: {} }),
        mcp("external", "search", { name: "list_projects" }),
        mcp(lease.server, "search", { command: "whoami" }),
      ],
    },
    { launch: { ...launch, harness: "antigravity" } },
    { lease: session },
  );
  try {
    const opened = f.next("request.opened");
    const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    const request = await Promise.race([opened, done.then(() => undefined)]);
    if (request?.type !== "request.opened") throw new Error("Missing external MCP approval");
    expect(f.agent.record.permissions).toEqual([
      { outcome: { outcome: "selected", optionId: "allow" } },
      { outcome: { outcome: "selected", optionId: "allow" } },
    ]);
    const next = f.next("request.opened");
    await f.adapter.respond(request.requestId, { type: "approval", optionId: "deny" });
    const command = await Promise.race([next, done.then(() => undefined)]);
    if (command?.type !== "request.opened") throw new Error("Missing command approval");
    await f.adapter.respond(command.requestId, { type: "approval", optionId: "deny" });
    await done;
    expect(f.agent.record.permissions.slice(2)).toEqual([
      { outcome: { outcome: "selected", optionId: "deny" } },
      { outcome: { outcome: "selected", optionId: "deny" } },
    ]);
  } finally {
    await f.adapter.disconnect();
    await runLifecycle(host.close());
  }
});

test("interactive permission requests open a host request and return the chosen option", async () => {
  const f = await open({ defaultTurn: [{ permission: { toolCallId: "t1" } }] });
  const opened = f.next("request.opened");
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  const request = await opened;
  if (request.type !== "request.opened") throw new Error("unreachable");
  expect(request.kind).toBe("permission");
  expect(request.payload).toMatchObject({
    type: "approval",
    options: expect.arrayContaining([expect.objectContaining({ id: "allow" })]),
  });
  expect(request).not.toHaveProperty("data");
  await rejects(
    f.adapter.respond(request.requestId, { type: "approval", optionId: "not-an-option" }),
    {
      code: "invalid-response",
    },
  );
  await f.adapter.respond(request.requestId, { type: "approval", optionId: "allow" });
  expect(await done).toMatchObject({ status: "completed" });
  expect(f.agent.record.permissions).toEqual([
    { outcome: { outcome: "selected", optionId: "allow" } },
  ]);
  await f.adapter.disconnect();
});

test.each([1, 2])(
  "v%i routes only a live descendant's permission to its interactive parent",
  async (version) => {
    const f = await open({
      protocolVersions: [version],
      turns: {
        go: [
          { child: { sessionId: "stranger", parent: "unrelated", running: true } },
          { permission: { sessionId: "stranger", toolCallId: "outside" } },
          { child: { sessionId: "research", running: true } },
          { child: { sessionId: "writer", parent: "research", running: true } },
          { permission: { sessionId: "writer", toolCallId: "publish" } },
          { child: { sessionId: "writer", parent: "research", running: false } },
          { child: { sessionId: "research", running: false } },
        ],
        later: [{ permission: { sessionId: "writer", toolCallId: "stale" } }],
        automatic: [
          { child: { sessionId: "worker", running: true } },
          { permission: { sessionId: "worker", toolCallId: "unattended" } },
          { child: { sessionId: "worker", running: false } },
        ],
      },
    });
    try {
      const opened = f.next("request.opened");
      const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
      const request = await Promise.race([opened, done.then(() => undefined)]);
      if (request?.type !== "request.opened")
        throw new Error("Child permission never reached the owner");
      await f.adapter.respond(request.requestId, { type: "approval", optionId: "allow" });
      expect(await done).toMatchObject({ status: "completed" });
      await f.adapter.turn({ inputIds: ["b"], text: "later" }, { mode: "interactive" });
      const backgroundRequest = f.next("request.opened");
      const background = f.adapter.turn(
        { inputIds: ["c"], text: "automatic" },
        { mode: "unattended" },
      );
      const permission = await Promise.race([backgroundRequest, background.then(() => undefined)]);
      if (permission?.type !== "request.opened")
        throw new Error("Background child permission never reached the owner");
      await f.adapter.respond(permission.requestId, { type: "approval", optionId: "allow" });
      await background;
      expect(f.agent.record.permissions.map(({ outcome }) => outcome)).toEqual([
        { outcome: "selected", optionId: "reject" },
        { outcome: "selected", optionId: "allow" },
        { outcome: "selected", optionId: "reject" },
        { outcome: "selected", optionId: "allow" },
      ]);
    } finally {
      await f.adapter.disconnect();
    }
  },
  10_000,
);

test("a null permission response cancels the native request", async () => {
  const f = await open({ defaultTurn: [{ permission: { toolCallId: "t1" } }] });
  const opened = f.next("request.opened");
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  const request = await opened;
  if (request.type !== "request.opened") throw new Error("unreachable");
  await f.adapter.respond(request.requestId, null);
  await done;
  expect(f.agent.record.permissions).toEqual([{ outcome: { outcome: "cancelled" } }]);
  await f.adapter.disconnect();
});

const schema = { type: "object" as const, properties: { name: { type: "string" as const } } };

test("unattended permissions and questions use the host request path", async () => {
  const f = await open({
    defaultTurn: [
      { permission: { toolCallId: "t1" } },
      { elicitation: { message: "Name?", requestedSchema: schema } },
    ],
  });
  const opened = f.next("request.opened");
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "unattended" });
  const permission = await Promise.race([opened, done.then(() => undefined)]);
  if (permission?.type !== "request.opened")
    throw new Error("Background permission never reached the host");
  const questionOpened = f.next("request.opened");
  await f.adapter.respond(permission.requestId, { type: "approval", optionId: "allow" });
  const question = await questionOpened;
  if (question.type !== "request.opened") throw new Error("unreachable");
  expect(question.kind).toBe("input");
  await f.adapter.respond(question.requestId, { type: "questions", answers: { name: ["Ada"] } });
  await done;
  expect(f.agent.record.permissions).toEqual([
    { outcome: { outcome: "selected", optionId: "allow" } },
  ]);
  expect(f.agent.record.elicitations).toEqual([{ action: "accept", content: { name: "Ada" } }]);
  await f.adapter.disconnect();
});

test("form elicitation opens an input request and validates the response shape", async () => {
  const f = await open({
    defaultTurn: [{ elicitation: { message: "Name?", requestedSchema: schema } }],
  });
  const opened = f.next("request.opened");
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  const request = await opened;
  if (request.type !== "request.opened") throw new Error("unreachable");
  expect(request.kind).toBe("input");
  expect(request.payload).toMatchObject({ type: "questions", title: "Name?" });
  await rejects(f.adapter.respond(request.requestId, { type: "approval", optionId: "accept" }), {
    code: "invalid-response",
  });
  await f.adapter.respond(request.requestId, { type: "questions", answers: { name: ["Ada"] } });
  await done;
  expect(f.agent.record.elicitations).toEqual([{ action: "accept", content: { name: "Ada" } }]);
  await f.adapter.disconnect();
});

test.each([
  { message: "Private", field: { type: "string", title: "API key" } },
  { message: "Enter your API key", field: { type: "string", title: "Answer" } },
])("a secret form leaves the adapter only as a decline reason (%j)", async ({ message, field }) => {
  const f = await open({
    defaultTurn: [
      {
        elicitation: {
          message,
          requestedSchema: {
            type: "object",
            properties: { key: field },
          },
        },
      },
    ],
  });
  try {
    const opened = f.next("request.opened");
    const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    const request = await opened;
    if (request.type !== "request.opened") throw new Error("unreachable");
    expect(request.payload).toEqual({ type: "unsupported", reason: "secret" });
    expect(request).not.toHaveProperty("data");
    await f.adapter.respond(request.requestId, null);
    await done;
    expect(f.agent.record.elicitations).toEqual([{ action: "decline" }]);
  } finally {
    await f.adapter.disconnect();
  }
});

test("a request the agent withdraws closes on the host, and the turn goes on", async () => {
  const f = await open({
    defaultTurn: [
      { elicitation: { message: "Name?", requestedSchema: schema, withdrawAfterMs: 50 } },
      { text: "Continued without an answer" },
    ],
  });
  const opened = f.next("request.opened");
  const closed = f.next("request.closed");
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  const request = await opened;
  if (request.type !== "request.opened") throw new Error("unreachable");
  expect(await closed).toEqual({ type: "request.closed", requestId: request.requestId });
  expect(await done).toMatchObject({ status: "completed" });
  expect(f.events.map((event) => event.body)).toContainEqual({
    type: "text",
    text: "Continued without an answer",
  });
  await rejects(f.adapter.respond(request.requestId, null), {
    code: "unknown-request",
  });
  await f.adapter.disconnect();
});

test("interrupt cancels pending requests and the turn ends interrupted", async () => {
  const f = await open({
    defaultTurn: [{ permission: { toolCallId: "t1" } }, { waitForCancel: true }],
  });
  const opened = f.next("request.opened");
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  await opened;
  expect(await f.adapter.interrupt()).toEqual({});
  expect(await done).toMatchObject({ status: "interrupted" });
  expect(f.agent.record.permissions).toEqual([{ outcome: { outcome: "cancelled" } }]);
  expect(f.calls("session/cancel")).toHaveLength(1);
  await f.adapter.disconnect();
});

test.each([v1Driver, v2Driver])(
  "v$version cancels requests received after interruption without opening or approving them",
  async (driver) => {
    const cancelling = Promise.withResolvers<void>();
    const releaseCancel = Promise.withResolvers<void>();
    const f = await open(
      {
        protocolVersions: [driver.version],
        defaultTurn: [
          { waitForRelease: true },
          { permission: { toolCallId: "ordinary" } },
          {
            permission: {
              toolCallId: "trusted-mcp",
              _meta: { is_mcp_tool_approval: true },
              options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
            },
          },
          { elicitation: { message: "Name?", requestedSchema: schema } },
        ],
      },
      { launch: { ...launch, harness: "codex" } },
      {},
      {
        drivers: [
          {
            ...driver,
            initialize: async (...args) => {
              const result = await driver.initialize(...args);
              if (result.type === "ready") {
                const cancel = result.connection.cancel.bind(result.connection);
                result.connection.cancel = (sessionId) =>
                  Effect.promise(() => {
                    cancelling.resolve();
                    return releaseCancel.promise;
                  }).pipe(Effect.andThen(cancel(sessionId)));
              }
              return result;
            },
          },
        ],
      },
    );
    let interrupted: Promise<unknown> | undefined;
    try {
      const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
      await f.agent.until((record) => record.waits.includes("waitForRelease"));
      interrupted = f.adapter.interrupt();
      await cancelling.promise;
      let opened = f.next("request.opened");
      f.agent.release();
      for (;;) {
        const request = await Promise.race([opened, done.then(() => undefined)]);
        if (!request) break;
        if (request.type !== "request.opened") throw new Error("Unexpected request event");
        opened = f.next("request.opened");
        await f.adapter.respond(request.requestId, null);
      }
      expect(await done).toMatchObject({ status: "interrupted" });
      expect(f.agent.record.permissions).toEqual([
        { outcome: { outcome: "cancelled" } },
        { outcome: { outcome: "cancelled" } },
      ]);
      expect(f.agent.record.elicitations).toEqual([{ action: "cancel" }]);
      expect(f.events.filter(({ body }) => body.type === "request.opened")).toEqual([]);
    } finally {
      releaseCancel.resolve();
      await interrupted;
      await f.adapter.disconnect();
    }
  },
);

test("steering joins the live turn through the extension and marks the input consumed", async () => {
  const f = await open({
    meta: { steering: { supported: true } },
    defaultTurn: [{ waitForSteer: true }, { text: "steered" }],
  });
  expect(f.adapter.capabilities).toMatchObject({ steer: true, steerEvidence: true });
  await rejects(f.adapter.steer!({ inputId: "x", text: "early" }), {
    code: "turn-not-live",
  });
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  await f.agent.until((record) => record.waits.includes("waitForSteer"));
  await f.adapter.steer!({ inputId: "b", text: "also this" });
  expect(await done).toMatchObject({ status: "completed", consumedInputIds: ["a", "b"] });
  expect(f.agent.record.steers).toEqual(["also this"]);
  expect(f.events).toContainEqual({
    body: { type: "input.consumed", inputId: "b" },
    scope: "turn",
  });
  await f.adapter.disconnect();
});

test("a steer the agent confirms after its turn ended is uncertain, not consumed", async () => {
  const f = await open({
    meta: { steering: { supported: true } },
    steerReplyAfterTurn: true,
    defaultTurn: [{ waitForSteer: true }, { text: "steered" }],
  });
  try {
    const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
    await f.agent.until((record) => record.waits.includes("waitForSteer"));
    const steered = f.adapter.steer!({ inputId: "b", text: "also this" }).then(
      () => undefined,
      (error: Error) => error,
    );
    expect(await done).toMatchObject({ status: "completed", consumedInputIds: ["a"] });
    expect(await steered).toMatchObject({ code: "native-request" });
    expect(f.events.some((event) => event.body.type === "input.consumed")).toBe(false);
  } finally {
    await f.adapter.disconnect();
  }
});

test("interrupt and disconnect settle a v2 turn without consuming its pending steer", async () => {
  const f = await open({
    protocolVersions: [2],
    v2: { holdPrompts: true },
    defaultTurn: [{ waitForCancel: true }],
  });
  const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  await f.agent.until((record) => record.waits.includes("waitForCancel"));
  const steering = f.adapter.steer!({ inputId: "b", text: "pending" });
  await f.agent.until(
    (record) => record.calls.filter((call) => call.method === "session/prompt").length === 2,
  );
  const [result] = await Promise.all([
    done,
    rejects(steering),
    f.adapter.interrupt(),
    f.adapter.disconnect(),
    f.adapter.disconnect(),
  ]);
  expect(result).toMatchObject({ status: "interrupted", consumedInputIds: ["a"] });
  expect(f.events.some(({ body }) => body.type === "input.consumed")).toBe(false);
  expect(f.calls("session/close")).toHaveLength(1);
  expect(f.calls("session/cancel")).toHaveLength(1);
});

test("an agent that never finishes initialize fails setup as a process timeout", async () => {
  const silent = {
    transport: {
      output: new WritableStream<Uint8Array>(),
      input: new ReadableStream<Uint8Array>(),
    },
    exited: new Promise<Error>(() => {}),
    stop: async () => {},
  };
  await rejects(
    createAcpAdapter(
      {
        launch,
        prefixChannel: "instructions",
        prefix: "",
        context: { directory: "C:/agent", emit: () => {} },
      },
      { spawn: () => silent, cache: new Map<string, AcpProtocolVersion>(), setupTimeoutMs: 20 },
    ),
    { code: "process-timeout" },
  );
});

test("without the steering extension the adapter cannot steer", async () => {
  const f = await open({});
  expect(f.adapter.capabilities.steer).toBe(false);
  expect("steer" in f.adapter).toBe(false);
  await f.adapter.disconnect();
});

test("v1 opens without waiting and applies commands announced during a turn", async () => {
  const events: string[] = [];
  const f = await open(
    {
      defaultTurn: [
        {
          v1Update: {
            sessionUpdate: "available_commands_update",
            availableCommands: [{ name: "compact", description: "Compact" }],
          },
        },
        { text: "hi" },
      ],
    },
    { log: (event) => events.push(event) },
  );
  expect(f.calls("session/new")).toHaveLength(1);
  expect(f.adapter.capabilities.compact).toBe(false);
  const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  expect(result.status).toBe("completed");
  expect(f.adapter.capabilities.compact).toBe(true);
  await f.adapter.disconnect();
  expect(events).not.toContain("acp.session.waiting");
});

test.each(
  ([1, 2] as const).flatMap((version) =>
    (
      [
        {
          stopReason: "refusal",
          code: "native-request",
          message: "The model provider refused this request.",
        },
        {
          stopReason: "max_tokens",
          code: "native-request",
          message: "The model reached its output limit before it finished.",
        },
        {
          stopReason: "max_turn_requests",
          code: "native-request",
          message: "The agent reached its request limit before it finished.",
        },
        {
          stopReason: "cancelled",
          code: "request-cancelled",
          message: "ACP compaction was cancelled.",
        },
      ] as const
    ).map((outcome) => ({ version, ...outcome })),
  ),
)(
  "v$version compaction reports $stopReason and clears its active state",
  async ({ version, stopReason, code, message }) => {
    const f = await open({
      protocolVersions: [version],
      commands: ["compact"],
      stopReason,
      turns: {
        prepare: [
          {
            v1Update: {
              sessionUpdate: "available_commands_update",
              availableCommands: [{ name: "compact", description: "Compact" }],
            },
          },
        ],
        "/compact": [{ text: "partial" }],
      },
    });
    try {
      if (version === 1)
        await f.adapter.turn({ inputIds: ["prepare"], text: "prepare" }, { mode: "interactive" });
      await rejects(f.adapter.compact!(), { code, message });
      expect(f.adapter.compacting).toBe(false);
      expect(f.events).toContainEqual({
        body: { type: "text", text: "partial" },
        scope: "session",
      });
      const result = await f.adapter.turn(
        { inputIds: ["a"], text: "next" },
        { mode: "interactive" },
      );
      expect(result.status).toBe(stopReason === "cancelled" ? "interrupted" : "failed");
      expect(f.calls("session/prompt")).toHaveLength(version === 1 ? 3 : 2);
    } finally {
      await f.adapter.disconnect();
    }
  },
);

test("failed compaction flushes partial output outside the turn", async () => {
  const f = await open({
    protocolVersions: [2],
    commands: ["compact"],
    turns: { "/compact": [{ text: "partial" }, { exit: 1 }] },
  });
  try {
    await rejects(f.adapter.compact!(), { code: "disconnected" });
    expect(f.events).toContainEqual({ body: { type: "text", text: "partial" }, scope: "session" });
  } finally {
    await f.adapter.disconnect();
  }
});

test("compact is available only when the session lists it, and reports the compaction", async () => {
  const plain = await open({});
  expect(plain.adapter.capabilities.compact).toBe(false);
  await plain.adapter.disconnect();

  const f = await open({ protocolVersions: [2], commands: ["compact", "review"] });
  expect(f.adapter.capabilities.compact).toBe(true);
  await f.adapter.compact!();
  expect(f.calls("session/prompt")).toMatchObject([
    { prompt: [{ type: "text", text: "/compact" }] },
  ]);
  expect(f.events).toEqual([
    {
      body: {
        type: "compaction",
        compactionId: "compaction-1",
        status: "in_progress",
        error: undefined,
      },
      scope: "session",
    },
    {
      body: {
        type: "compaction",
        compactionId: "compaction-1",
        status: "completed",
        error: undefined,
      },
      scope: "session",
    },
  ]);
  await f.adapter.disconnect();
});

test("native compaction needs no compact command and its last usage carries into the next turn", async () => {
  for (const protocolVersions of [[1], [2]]) {
    const f = await open({
      protocolVersions,
      turns: {
        first: [
          { usage: { used: 900, size: 1000 } },
          { compaction: "in_progress" },
          { compaction: "completed" },
          { usage: { used: 100, size: 1000 } },
        ],
        second: [{ text: "Continued." }],
      },
    });
    try {
      expect(f.adapter.capabilities.compact).toBe(false);
      const first = await f.adapter.turn(
        { inputIds: ["a"], text: "first" },
        { mode: "interactive" },
      );
      expect(f.adapter.compacting).toBe(false);
      const second = await f.adapter.turn(
        { inputIds: ["b"], text: "second" },
        { mode: "interactive" },
      );
      expect(first.usage).toMatchObject({ contextUsed: 100, contextWindow: 1000 });
      expect(second.usage).toMatchObject({ contextUsed: 100, contextWindow: 1000 });
      expect(
        f.events.filter((event) => event.body.type === "compaction").map((event) => event.body),
      ).toEqual([
        {
          type: "compaction",
          compactionId: "compaction-1",
          status: "in_progress",
          error: undefined,
        },
        { type: "compaction", compactionId: "compaction-1", status: "completed", error: undefined },
      ]);
      expect(f.calls("session/prompt")).toHaveLength(2);
    } finally {
      await f.adapter.disconnect();
    }
  }
});

test("an unfinished native compaction prevents another prompt even after the turn returned", async () => {
  const f = await open({ defaultTurn: [{ compaction: "in_progress" }] });
  try {
    await f.adapter.turn({ inputIds: ["a"], text: "first" }, { mode: "interactive" });
    expect(f.adapter.compacting).toBe(true);
    await rejects(f.adapter.turn({ inputIds: ["b"], text: "second" }, { mode: "interactive" }), {
      code: "turn-active",
    });
    expect(f.calls("session/prompt")).toHaveLength(1);
  } finally {
    await f.adapter.disconnect();
  }
});

test("disconnect closes the session when advertised and stops the agent", async () => {
  const f = await open({ agentCapabilities: { sessionCapabilities: { close: {} } } });
  await f.adapter.disconnect();
  expect(f.calls("session/close")).toEqual([{ sessionId: "fake-session-1" }]);
  expect(await f.agent.exited).toBeInstanceOf(Error);
});

test("an agent exit fails the live turn and reports the lost connection", async () => {
  const f = await open({ defaultTurn: [{ text: "partial" }, { exit: 1 }] });
  const result = await f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
  expect(result.status).toBe("failed");
  const bodies = f.events.map((event) => event.body);
  expect(bodies).toContainEqual({ type: "text", text: "partial" });
  expect(bodies).toContainEqual(expect.objectContaining({ type: "error", code: "disconnected" }));
  await rejects(f.adapter.turn({ inputIds: ["b"], text: "again" }, { mode: "interactive" }), {
    code: "disconnected",
  });
  await f.adapter.disconnect();
});
