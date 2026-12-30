import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import { createStartupMcp, type McpLease } from "../mcp/mcp.ts";
import { runLifecycle } from "../native.ts";
import { startFakeAgent, type FakeAgent, type FakeAgentScript } from "../testing/fake-agent.ts";
import { testServer, testToolProvider, type TestBinding } from "../testing/tool-provider.ts";
import type { AcpLaunch, AcpProtocolVersion } from "./api.ts";
import type { AcpDiagnosticFields } from "./connection/diagnostics.ts";
import { createAcpAdapter } from "./test-support.ts";
import { v1Driver } from "./v1/driver.ts";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Effect } from "effect";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const launch: AcpLaunch = { harness: "claude", command: "fake", args: [], version: "1" };
const binding: TestBinding = { turnId: "0d6f4c3e-8b4f-4c39-9d7e-3f1c2a5b6e71", attempt: 1 };
const turn = { turnId: binding.turnId, binding };
const listProjects = {
  mcp: {
    server: testServer.name,
    method: "tools/call",
    params: { name: "list_projects", arguments: {} },
  },
};

let folder: string;
let host: Effect.Success<ReturnType<typeof createStartupMcp>>;
let calls: ReturnType<typeof testToolProvider>["calls"];
let stallWorkspace: boolean;
let workspaceCalled: PromiseWithResolvers<void>;

beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  folder = await mkdtemp(join(tmpdir(), "opencode", "acp-mcp-test-"));
  stallWorkspace = false;
  workspaceCalled = Promise.withResolvers<void>();
  const tools = testToolProvider(async () => {
    workspaceCalled.resolve();
    if (stallWorkspace) await new Promise<never>(() => {});
    return { success: true, data: { items: [], nextCursor: null } };
  });
  calls = tools.calls;
  host = await runLifecycle(
    createStartupMcp({
      ...tools.provider,
      available: (name, current) => name !== "read_private" || current.attempt === 1,
    }),
  );
});
afterEach(async () => {
  await runLifecycle(host.close());
  await rm(folder, { recursive: true, force: true });
});

function issue(): McpLease {
  return host.issue({
    organizationId: "org-a",
    agentId: "agent-a",
    sessionId: "session-a",
    tools: ["list_projects"],
    folder,
  });
}

async function open(script: FakeAgentScript, lease: McpLease) {
  let agent: FakeAgent | undefined;
  const diagnostics: { event: string; fields: AcpDiagnosticFields }[] = [];
  const adapter = await createAcpAdapter(
    {
      launch,
      prefixChannel: "instructions",
      prefix: "",
      log: (event, fields) => diagnostics.push({ event, fields }),
      context: {
        directory: folder,
        emit: (_body: HarnessEventBody) => {},
        lease,
      },
    },
    {
      spawn: () => (agent = startFakeAgent(script)),
      cache: new Map<string, AcpProtocolVersion>(),
    },
  );
  const fake = agent!;
  return {
    adapter,
    diagnostics,
    record: fake.record,
    setup: () => fake.record.calls.find((call) => call.method === "session/new")?.params,
    run: () => adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" }),
  };
}

const toolList = z.object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) });
const toolCall = z.object({
  result: z.object({
    isError: z.boolean().optional(),
    structuredContent: z.json().optional(),
    content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
  }),
});

for (const failure of ["registration", "resume", "model"] as const) {
  test(`failed ${failure} releases only the ACP resources acquired during setup`, async () => {
    const agent = startFakeAgent({
      requireAuth: failure === "resume",
      agentCapabilities: {
        mcpCapabilities: { acp: true },
        sessionCapabilities: { resume: {}, close: {} },
      },
    });
    const cleaned: string[] = [];
    let stops = 0;
    const setup = createAcpAdapter(
      {
        launch,
        prefixChannel: "instructions",
        prefix: "",
        resumeId: failure === "resume" ? "existing" : undefined,
        context: { directory: folder, lease: issue(), model: "missing", emit: () => {} },
        log: (event, fields) => {
          if (event === "acp.cleanup.completed") cleaned.push(String(fields.resource));
        },
      },
      {
        spawn: () => ({
          ...agent,
          stop: async () => {
            stops++;
            await agent.stop();
          },
        }),
        drivers: [
          {
            ...v1Driver,
            initialize: async (...args) => {
              const result = await v1Driver.initialize(...args);
              if (failure === "registration" && result.type === "ready")
                result.connection.provideMcpServer = () => {
                  throw new Error("registration failed");
                };
              return result;
            },
          },
        ],
        cache: new Map<string, AcpProtocolVersion>(),
      },
    );
    if (failure === "registration") await rejects(setup, /registration failed/);
    else
      await rejects(setup, {
        code: failure === "resume" ? "native-auth-required" : "unsupported-capability",
      });
    expect(stops).toBe(1);
    expect(cleaned.sort()).toEqual(
      failure === "registration" ? ["mcp-server"] : ["mcp-registration", "mcp-server"],
    );
    expect(
      agent.record.calls
        .filter((call) => call.method === "session/close")
        .map((call) => call.params),
    ).toEqual(failure === "model" ? [{ sessionId: "fake-session-1" }] : []);
  });
}

test("an agent that advertises MCP-over-ACP gets the lease's tools over mcp/message during a turn", async () => {
  const lease = issue();
  const f = await open(
    {
      agentCapabilities: { mcpCapabilities: { acp: true } },
      defaultTurn: [{ mcp: { server: testServer.name, method: "tools/list" } }, listProjects],
    },
    lease,
  );
  expect(f.setup()).toEqual({
    cwd: folder,
    mcpServers: [{ type: "acp", name: testServer.name, serverId: expect.any(String) }],
  });
  lease.bind(turn);
  await f.run();
  lease.unbind();
  const [listed, called] = f.record.mcp;
  expect(toolList.parse(listed).result.tools.map((tool) => tool.name)).toEqual(["list_projects"]);
  expect(toolCall.parse(called).result.structuredContent).toEqual({ items: [], nextCursor: null });
  expect(calls).toEqual([
    {
      readFile: expect.any(Function),
      tool: "list_projects",
      input: { limit: 25 },
      organizationId: "org-a",
      agentId: "agent-a",
      sessionId: "session-a",
      binding,
    },
  ]);
  await f.adapter.disconnect();
});

test("MCP-over-ACP discovery preserves preload metadata within the lease", async () => {
  const lease = host.issue({
    organizationId: "org-a",
    agentId: "agent-a",
    sessionId: "session-a",
    tools: ["read_private", "list_projects"],
    folder,
  });
  const f = await open(
    {
      agentCapabilities: { mcpCapabilities: { acp: true } },
      defaultTurn: [{ mcp: { server: testServer.name, method: "tools/list" } }],
    },
    lease,
  );
  try {
    lease.bind(turn);
    await f.run();
    expect(f.record.mcp[0]).toMatchObject({
      result: {
        tools: [
          { name: "read_private", _meta: { "anthropic/alwaysLoad": true } },
          { name: "list_projects" },
        ],
      },
    });
    const listed = z
      .object({
        result: z.object({
          tools: z.array(z.object({ _meta: z.record(z.string(), z.unknown()).optional() })),
        }),
      })
      .parse(f.record.mcp[0]);
    expect(listed.result.tools).toHaveLength(2);
    expect(listed.result.tools[1]?._meta).toBeUndefined();
  } finally {
    lease.unbind();
    await f.adapter.disconnect();
  }
});

test.each([1, 2])(
  "v%i MCP-over-ACP refreshes the catalog when a session gets a restricted turn",
  async (version) => {
    const lease = host.issue({
      organizationId: "org-a",
      agentId: "agent-a",
      sessionId: "session-a",
      tools: ["read_private", "list_projects"],
      folder,
    });
    const f = await open(
      {
        protocolVersions: [version],
        agentCapabilities: { mcpCapabilities: { acp: true } },
        v2: { capabilities: { session: { mcp: { acp: {} } } } },
        defaultTurn: [{ mcp: { server: testServer.name, method: "tools/list" } }],
      },
      lease,
    );
    try {
      lease.bind(turn);
      await f.run();
      lease.unbind();
      lease.bind({ ...turn, binding: { ...binding, attempt: 2 } });
      await f.run();
      expect(
        f.record.mcp.map((reply) => toolList.parse(reply).result.tools.map((tool) => tool.name)),
      ).toEqual([["read_private", "list_projects"], ["list_projects"]]);
    } finally {
      lease.unbind();
      await f.adapter.disconnect();
    }
  },
);

// oxlint-disable-next-line architecture/schema-only-test -- Verifies image bytes and MIME type survive MCP-over-ACP; the schema only extracts the recorded response.
test("an image result reaches an MCP-over-ACP agent as an image block", async () => {
  const file = "bug";
  const data = Buffer.from("webp bytes").toString("base64");
  const images = await runLifecycle(
    createStartupMcp(
      testToolProvider(async () => ({
        success: true,
        data: { file, content: { kind: "image", mimeType: "image/webp" } },
        image: { data, mimeType: "image/webp" },
      })).provider,
    ),
  );
  try {
    const lease = images.issue({
      organizationId: "org-a",
      agentId: "agent-a",
      sessionId: "session-a",
      tools: ["read_file"],
      folder,
    });
    const f = await open(
      {
        agentCapabilities: { mcpCapabilities: { acp: true } },
        defaultTurn: [
          {
            mcp: {
              server: testServer.name,
              method: "tools/call",
              params: { name: "read_file", arguments: { file } },
            },
          },
        ],
      },
      lease,
    );
    lease.bind(turn);
    await f.run();
    lease.unbind();
    const result = z
      .object({
        result: z.object({
          content: z.tuple([
            z.object({ type: z.literal("text") }),
            z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string() }),
          ]),
        }),
      })
      .parse(f.record.mcp[0]);
    expect(result.result.content[1]).toEqual({ type: "image", data, mimeType: "image/webp" });
    await f.adapter.disconnect();
  } finally {
    await runLifecycle(images.close());
  }
});

test("MCP-over-ACP calls outside a bound turn return NO_TURN and never reach the workspace", async () => {
  const lease = issue();
  const f = await open(
    { agentCapabilities: { mcpCapabilities: { acp: true } }, defaultTurn: [listProjects] },
    lease,
  );
  await f.run();
  const { result } = toolCall.parse(f.record.mcp[0]);
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0].text)).toMatchObject({ code: "NO_TURN" });
  expect(calls).toEqual([]);
  await f.adapter.disconnect();
});

test("a revoked lease fails the MCP-over-ACP binding, as HTTP answers 401", async () => {
  const lease = issue();
  const f = await open(
    { agentCapabilities: { mcpCapabilities: { acp: true } }, defaultTurn: [listProjects] },
    lease,
  );
  lease.bind(turn);
  lease.revoke();
  await f.run();
  expect(f.record.mcp).toEqual([{ acpError: expect.objectContaining({ code: -32603 }) }]);
  expect(calls).toEqual([]);
  await f.adapter.disconnect();
});

test("disconnect finishes while an MCP-over-ACP request is still in flight", async () => {
  stallWorkspace = true;
  const lease = issue();
  const f = await open(
    { agentCapabilities: { mcpCapabilities: { acp: true } }, defaultTurn: [listProjects] },
    lease,
  );
  lease.bind(turn);
  void f.run();
  await workspaceCalled.promise;
  const outcome = await Promise.race([
    Promise.all([f.adapter.disconnect(), f.adapter.disconnect()]).then(() => "disconnected"),
    new Promise((resolve) => setTimeout(() => resolve("still waiting"), 8_000)),
  ]);
  expect(outcome).toBe("disconnected");
  expect(f.diagnostics.filter((entry) => entry.event === "acp.connect.closed")).toHaveLength(1);
}, 15_000);

test("disconnect finishes while the agent holds an MCP subscription stream open", async () => {
  const lease = issue();
  const f = await open(
    {
      agentCapabilities: { mcpCapabilities: { acp: true } },
      // Claude Code's MCP client keeps a subscriptions/listen stream open until the server closes.
      defaultTurn: [
        {
          mcp: {
            server: testServer.name,
            method: "subscriptions/listen",
            params: { notifications: { toolsListChanged: true } },
          },
        },
      ],
    },
    lease,
  );
  const reached = Promise.withResolvers<void>();
  const endpoint = lease.endpoint!;
  const touch = endpoint.touch.bind(endpoint);
  endpoint.touch = () => {
    reached.resolve();
    return touch();
  };
  void f.run();
  await reached.promise;
  const outcome = await Promise.race([
    f.adapter.disconnect().then(() => "disconnected"),
    new Promise((resolve) => setTimeout(() => resolve("still waiting"), 8_000)),
  ]);
  expect(outcome).toBe("disconnected");
  expect(f.diagnostics).toContainEqual({
    event: "acp.cleanup.completed",
    fields: expect.objectContaining({ resource: "mcp-server" }),
  });
  expect(f.diagnostics).toContainEqual({
    event: "acp.cleanup.completed",
    fields: expect.objectContaining({ resource: "mcp-registration" }),
  });
}, 15_000);

test("ACP tools need no listener and concurrent HTTP fallbacks share one", async () => {
  const listen = spyOn(Server.prototype, "listen");
  try {
    const tools = testToolProvider();
    const mixed = await runLifecycle(createStartupMcp(tools.provider));
    const session = (sessionId: string) =>
      mixed.issue({
        organizationId: "org-a",
        agentId: "agent-a",
        sessionId,
        tools: ["list_projects"],
        folder,
      });
    try {
      const lease = session("native");
      lease.bind(turn);
      const native = await open(
        { agentCapabilities: { mcpCapabilities: { acp: true } }, defaultTurn: [listProjects] },
        lease,
      );
      await native.run();
      await native.adapter.disconnect();
      expect(tools.calls).toHaveLength(1);
      expect(listen).toHaveBeenCalledTimes(0);
      const http = { agentCapabilities: { mcpCapabilities: { http: true } } };
      const peers = await Promise.all([open(http, session("a")), open(http, session("b"))]);
      await Promise.all(peers.map((peer) => peer.adapter.disconnect()));
      expect(listen).toHaveBeenCalledTimes(1);
    } finally {
      await runLifecycle(mixed.close());
    }
  } finally {
    listen.mockRestore();
  }
});

test("without MCP-over-ACP the lease is declared over HTTP with its bearer token", async () => {
  const lease = issue();
  const f = await open({ agentCapabilities: { mcpCapabilities: { http: true } } }, lease);
  const { url, token } = await runLifecycle(lease.http());
  expect(f.setup()).toEqual({
    cwd: folder,
    mcpServers: [
      {
        type: "http",
        name: testServer.name,
        url,
        headers: [{ name: "Authorization", value: `Bearer ${token}` }],
      },
    ],
  });
  await f.adapter.disconnect();
});
