import type {
  JsonObject,
  ToolCall,
  ToolCallResult,
  ToolProvider,
} from "@substrate/contracts/harness-runtime";

import { runLifecycle } from "../native.ts";
import {
  testHint,
  testServer,
  testToolProvider,
  type TestBinding,
} from "../testing/tool-provider.ts";
import { createStartupMcp, type McpLeaseOptions } from "./mcp.ts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const agentId = "ad4f709e-b80e-40f5-80ee-588e1db066e5";
const binding: TestBinding = { turnId: "0d6f4c3e-8b4f-4c39-9d7e-3f1c2a5b6e71", attempt: 1 };
const turn = { turnId: binding.turnId, binding };
let folder: string;

beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  folder = await mkdtemp(join(tmpdir(), "opencode", "mcp-test-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

function leaseOptions(overrides: Partial<McpLeaseOptions> = {}): McpLeaseOptions {
  return {
    organizationId: "org-a",
    agentId,
    sessionId: "session-a",
    tools: [
      "list_projects",
      "delete_record",
      "read_file",
      "download_file",
      "read_private",
      "read_archive",
    ],
    folder,
    ...overrides,
  };
}

async function connected(
  handle?: Parameters<typeof testToolProvider>[0],
  options = leaseOptions(),
  discovery?: ToolProvider["discovery"],
  available?: ToolProvider<TestBinding>["available"],
  replaySafe?: ToolProvider<TestBinding>["replaySafe"],
  unavailableTool?: ToolProvider<TestBinding>["unavailableTool"],
) {
  const tools = testToolProvider(handle);
  const host = await runLifecycle(
    createStartupMcp({ ...tools.provider, discovery, available, replaySafe, unavailableTool }),
  );
  const lease = host.issue(options);
  const { url, token } = await runLifecycle(lease.http());
  const client = new Client({ name: "mcp-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return {
    calls: tools.calls,
    host,
    lease,
    client,
    async close() {
      await client.close();
      await runLifecycle(host.close());
    },
  };
}

const answer = (result: ToolCallResult) => async () => result;

const discovery = { search: "find", execute: "run", direct: ["read_private"] };

test("an external result cannot reach a later turn after the original turn ends", async () => {
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<ToolCallResult>();
  const mcp = await connected(async () => {
    started.resolve();
    return result.promise;
  });
  try {
    mcp.lease.bind(turn);
    const pending = mcp.lease.endpoint!.call("read_private", { id: "record" });
    await started.promise;
    mcp.lease.unbind();
    const nextTurnId = crypto.randomUUID();
    mcp.lease.bind({ turnId: nextTurnId, binding: { ...binding, turnId: nextTurnId } });
    result.resolve({ success: true, data: { secret: "prior-turn-private-content" } });
    const received = await pending;
    expect(received.isError).toBe(true);
    expect(JSON.stringify(received)).not.toContain("prior-turn-private-content");
  } finally {
    await mcp.close();
  }
});

test("external operations cannot hide under the replay-safe execute facade on either transport", async () => {
  const mcp = await connected(
    undefined,
    leaseOptions(),
    discovery,
    undefined,
    (tool) => tool !== "read_private",
  );
  try {
    mcp.lease.bind(turn);
    const wrapped = { name: "read_private", input: { id: "record" } };
    expect((await mcp.client.callTool({ name: "run", arguments: wrapped })).isError).toBe(true);
    expect((await mcp.lease.endpoint!.call("run", wrapped)).isError).toBe(true);
    expect(mcp.calls).toHaveLength(0);
    expect(
      (await mcp.client.callTool({ name: "read_private", arguments: { id: "record" } })).isError,
    ).not.toBe(true);
    expect(mcp.calls.map((call) => call.tool)).toEqual(["read_private"]);
    mcp.lease.unbind();
    expect((await mcp.lease.endpoint!.call("read_private", { id: "record" })).isError).toBe(true);
    expect(mcp.calls).toHaveLength(1);
  } finally {
    await mcp.close();
  }
});

test("discovery returns previews, then exact schemas, and dispatches only leased operations", async () => {
  const mcp = await connected(undefined, leaseOptions(), discovery);
  try {
    expect((await mcp.client.listTools()).tools.map((tool) => tool.name)).toEqual([
      "read_private",
      "find",
      "run",
    ]);
    expect((await mcp.client.callTool({ name: "find", arguments: {} })).isError).toBe(true);
    mcp.lease.bind(turn);
    const previews = await mcp.client.callTool({ name: "find", arguments: { query: "list" } });
    expect(previews.structuredContent).toEqual({
      items: [{ name: "list_projects", description: "List projects." }],
      total: 1,
      truncated: false,
    });
    const schema = await mcp.client.callTool({
      name: "find",
      arguments: { name: "list_projects" },
    });
    expect(schema.structuredContent).toMatchObject({
      items: [],
      total: 1,
      truncated: false,
      tool: {
        name: "list_projects",
        inputSchema: { properties: { limit: { type: "integer" } } },
        outputSchema: { type: "object" },
      },
    });
    expect(
      (await mcp.client.callTool({ name: "run", arguments: { name: "list_projects", input: {} } }))
        .structuredContent,
    ).toEqual({ items: [], nextCursor: null });
    expect(mcp.calls).toHaveLength(1);
    expect(mcp.calls[0]).toMatchObject({ tool: "list_projects", input: { limit: 25 }, binding });
    for (const input of [
      { name: "unknown", input: {} },
      { name: "list_projects", input: { limit: 101 } },
    ])
      expect((await mcp.client.callTool({ name: "run", arguments: input })).isError).toBe(true);
    expect((await mcp.client.callTool({ name: "list_projects", arguments: {} })).isError).toBe(
      true,
    );
    expect(mcp.calls).toHaveLength(1);
    const bounded = await mcp.client.callTool({ name: "find", arguments: { limit: 2 } });
    expect(bounded.structuredContent).toMatchObject({ total: 6, truncated: true });
    expect(JSON.parse(text(bounded)).items).toHaveLength(2);
  } finally {
    await mcp.close();
  }
});

test("the host can explain retired operations without exposing tools outside the lease", async () => {
  const message = "old_read was replaced: use read_private.";
  const mcp = await connected(undefined, leaseOptions(), discovery, undefined, undefined, (name) =>
    name === "old_read" ? message : undefined,
  );
  const { lease } = mcp;
  try {
    lease.bind(turn);
    const requests: Array<[string, JsonObject]> = [
      ["find", { name: "old_read" }],
      ["find", { names: ["old_read"] }],
      ["run", { name: "old_read", input: {} }],
      ["old_read", {}],
    ];
    for (const [tool, input] of requests) {
      const result = await lease.endpoint!.call(tool, input);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(message);
      if (tool !== "old_read") {
        const remote = await mcp.client.callTool({ name: tool, arguments: input });
        expect(remote.isError).toBe(true);
        expect(text(remote)).toContain(message);
      }
    }
    for (const name of ["private_operation", "disabled_operation"]) {
      const result = await lease.endpoint!.call("run", { name, input: {} });
      const message = text(result);
      expect(message).toContain("Operation unavailable on this session.");
      expect(message).not.toContain(name);
    }
    expect(mcp.calls).toHaveLength(0);
    lease.unbind();
    expect(text(await lease.endpoint!.call("old_read", {}))).not.toContain(message);
  } finally {
    await mcp.close();
  }
});

test("rebinding filters discovery, cached calls and direct tools for just that attempt", async () => {
  const mcp = await connected(
    undefined,
    leaseOptions(),
    discovery,
    (name, current) =>
      current.attempt !== 2 || (name !== "list_projects" && name !== "read_private"),
  );
  const find = () => mcp.client.callTool({ name: "find", arguments: { name: "list_projects" } });
  try {
    mcp.lease.bind(turn);
    expect((await find()).structuredContent).toMatchObject({ tool: { name: "list_projects" } });
    mcp.lease.unbind();
    mcp.lease.bind({ ...turn, binding: { ...binding, attempt: 2 } });
    expect((await find()).isError).toBe(true);
    expect((await mcp.client.listTools()).tools.map((tool) => tool.name)).not.toContain(
      "read_private",
    );
    expect(
      (await mcp.client.callTool({ name: "run", arguments: { name: "list_projects", input: {} } }))
        .isError,
    ).toBe(true);
    expect(mcp.calls).toHaveLength(0);
    mcp.lease.unbind();
    mcp.lease.bind({ ...turn, binding: { ...binding, attempt: 3 } });
    expect((await find()).structuredContent).toMatchObject({ tool: { name: "list_projects" } });
    expect((await mcp.client.listTools()).tools.map((tool) => tool.name)).toContain("read_private");
  } finally {
    await mcp.close();
  }
});

test("a direct-only lease calls its preloaded operation without discovery wrappers", async () => {
  const mcp = await connected(
    answer({ success: true, data: { saved: true } }),
    leaseOptions({ tools: ["read_private"] }),
    discovery,
  );
  try {
    const tools = (await mcp.client.listTools()).tools;
    expect(tools.map((tool) => tool.name)).toEqual(["read_private"]);
    expect(tools[0]?._meta).toEqual({
      "anthropic/alwaysLoad": true,
      "antigravity/alwaysLoad": true,
    });
    mcp.lease.bind(turn);
    expect(
      (await mcp.client.callTool({ name: "read_private", arguments: { id: "a" } }))
        .structuredContent,
    ).toEqual({ saved: true });
    expect(mcp.calls[0]).toMatchObject({ tool: "read_private", input: { id: "a" }, binding });
  } finally {
    await mcp.close();
  }
});

function text(result: Awaited<ReturnType<Client["callTool"]>>) {
  // SAFETY: this server returns every result as a single text content block.
  const [content] = result.content as { type: "text"; text: string }[];
  return content!.text;
}

test("initialization uses the provider's identity and offers only the lease's tools", async () => {
  const mcp = await connected(undefined, leaseOptions({ tools: ["list_projects", "unknown"] }));
  try {
    expect(mcp.client.getServerVersion()).toMatchObject({ name: testServer.name });
    expect(mcp.client.getInstructions()).toBe(testServer.instructions);
    const tools = (await mcp.client.listTools()).tools;
    expect(tools.map((tool) => tool.name)).toEqual(["list_projects"]);
    expect(tools[0]?.annotations).toMatchObject({
      title: "List projects",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    mcp.lease.bind(turn);
    expect((await mcp.client.callTool({ name: "delete_record", arguments: {} })).isError).toBe(
      true,
    );
    expect(mcp.calls).toEqual([]);
  } finally {
    await mcp.close();
  }
});

test("calls carry lease identity and the bound turn; calls outside a turn are rejected", async () => {
  const mcp = await connected();
  try {
    const outside = await mcp.client.callTool({ name: "list_projects", arguments: {} });
    expect(outside.isError).toBe(true);
    expect(JSON.parse(text(outside))).toEqual({
      code: "NO_TURN",
      message: "No turn is running for this session.",
      hint: testHint("NO_TURN"),
    });
    expect(mcp.calls).toEqual([]);

    mcp.lease.bind(turn);
    expect(
      (await mcp.client.callTool({ name: "list_projects", arguments: {} })).structuredContent,
    ).toEqual({ items: [], nextCursor: null });
    expect(mcp.calls).toEqual([
      {
        readFile: expect.any(Function),
        tool: "list_projects",
        input: { limit: 25 },
        organizationId: "org-a",
        agentId,
        sessionId: "session-a",
        binding,
      },
    ]);

    mcp.lease.unbind();
    expect((await mcp.client.callTool({ name: "list_projects", arguments: {} })).isError).toBe(
      true,
    );
    expect(mcp.calls).toHaveLength(1);
  } finally {
    await mcp.close();
  }
});

test("HTTP discovery preloads only marked tools within the lease", async () => {
  const mcp = await connected(
    undefined,
    leaseOptions({ tools: ["read_private", "list_projects"] }),
  );
  try {
    const tools = (await mcp.client.listTools()).tools;
    expect(tools.map((tool) => tool.name)).toEqual(["read_private", "list_projects"]);
    expect(tools[0]?._meta).toEqual({
      "anthropic/alwaysLoad": true,
      "antigravity/alwaysLoad": true,
    });
    expect(tools[1]?._meta).toBeUndefined();
    expect(
      (await mcp.client.callTool({ name: "read_private", arguments: { id: "a" } })).isError,
    ).toBe(true);
    expect(mcp.calls).toEqual([]);
  } finally {
    await mcp.close();
  }
});

test("input that fails the tool's schema never reaches the provider", async () => {
  const mcp = await connected();
  try {
    mcp.lease.bind(turn);
    const spoofed = await mcp.client.callTool({
      name: "list_projects",
      arguments: { organizationId: "other-org", turn: binding },
    });
    expect(spoofed.isError).toBe(true);
    expect(mcp.calls).toEqual([]);
  } finally {
    await mcp.close();
  }
});

test("a discovered tool cannot run after its session lease is revoked", async () => {
  const mcp = await connected();
  try {
    const tools = (await mcp.client.listTools()).tools;
    expect(tools.some((tool) => tool.name === "list_projects")).toBe(true);
    mcp.lease.bind(turn);
    mcp.lease.revoke();
    await rejects(mcp.client.callTool({ name: "list_projects", arguments: {} }));
    expect(mcp.calls).toEqual([]);
  } finally {
    await mcp.close();
  }
});

const items = Array.from({ length: 200 }, (_, index) => ({
  id: crypto.randomUUID(),
  name: `Project ${index} ${"x".repeat(40)}`,
}));
const listInput = z.object({ limit: z.number() });

test("tools publish an output schema only when the provider describes their output", async () => {
  const mcp = await connected();
  try {
    const tools = new Map((await mcp.client.listTools()).tools.map((tool) => [tool.name, tool]));
    expect(tools.get("list_projects")?.outputSchema).toMatchObject({
      type: "object",
      properties: { items: { type: "array" }, nextCursor: {} },
      required: ["items", "nextCursor"],
    });
    expect(tools.get("read_archive")?.outputSchema).toBeUndefined();
  } finally {
    await mcp.close();
  }
});

test("results above the offload limit are written inside the folder and the text names the file", async () => {
  const mcp = await connected(answer({ success: true, data: { items, nextCursor: null } }));
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "list_projects", arguments: {} });
    const path = `.substrate/outputs/${binding.turnId}/list_projects-1.json`;
    expect(result.structuredContent).toEqual({ items, nextCursor: null });
    expect(JSON.parse(text(result))).toMatchObject({ truncated: true, path });
    expect(text(result)).not.toContain(items.at(-1)!.id);
    expect(JSON.parse(await readFile(join(folder, path), "utf8"))).toEqual({
      items,
      nextCursor: null,
    });
    expect(await readdir(join(folder, ".substrate", "outputs", binding.turnId))).toEqual([
      "list_projects-1.json",
    ]);
  } finally {
    await mcp.close();
  }
});

test("concurrent offloaded calls of one tool write separate files", async () => {
  const both = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let arrived = 0;
  const mcp = await connected(async (call) => {
    if (++arrived === 2) both.resolve();
    await release.promise;
    const { limit } = listInput.parse(call.input);
    return { success: true, data: { items, nextCursor: `${limit}` } };
  });
  try {
    mcp.lease.bind(turn);
    const first = mcp.client.callTool({ name: "list_projects", arguments: { limit: 1 } });
    const second = mcp.client.callTool({ name: "list_projects", arguments: { limit: 2 } });
    await both.promise;
    release.resolve();
    const results = await Promise.all([first, second]);
    const paths = results.map((result) => String(JSON.parse(text(result)).path));
    expect(new Set(paths).size).toBe(2);
    for (const [index, path] of paths.entries())
      expect(JSON.parse(await readFile(join(folder, path), "utf8"))).toEqual({
        items,
        nextCursor: String(index + 1),
      });
  } finally {
    await mcp.close();
  }
});

test("a late call keeps earlier files but cannot disclose or offload into the next turn", async () => {
  const next: TestBinding = { turnId: "6a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d", attempt: 1 };
  const second = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const mcp = await connected(async (call) => {
    const { limit } = listInput.parse(call.input);
    if (limit === 2) {
      second.resolve();
      await release.promise;
    }
    return { success: true, data: { items, nextCursor: `${limit}` } };
  });
  try {
    mcp.lease.bind(turn);
    await mcp.client.callTool({ name: "list_projects", arguments: { limit: 1 } });
    const late = mcp.client.callTool({ name: "list_projects", arguments: { limit: 2 } });
    await second.promise;
    mcp.lease.unbind();
    mcp.lease.bind({ turnId: next.turnId, binding: next });
    release.resolve();
    const result = await late;
    const outputs = join(folder, ".substrate", "outputs", binding.turnId);
    expect(JSON.parse(await readFile(join(outputs, "list_projects-1.json"), "utf8"))).toEqual({
      items,
      nextCursor: "1",
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(await readdir(outputs)).toEqual(["list_projects-1.json"]);
  } finally {
    await mcp.close();
  }
});

test("changing the binding during offload suppresses the result", async () => {
  const data = { items, nextCursor: null };
  const mcp = await connected(answer({ success: true, data }));
  Object.defineProperty(data, "toJSON", {
    value() {
      queueMicrotask(() => mcp.lease.unbind());
      return { items, nextCursor: null };
    },
  });
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "list_projects", arguments: { limit: 1 } });
    expect(await readdir(join(folder, ".substrate", "outputs", binding.turnId))).toContain(
      "list_projects-1.json",
    );
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  } finally {
    await mcp.close();
  }
});

test("an inline result stays in the turn however large it is", async () => {
  const data = { items, nextCursor: null };
  const mcp = await connected(answer({ success: true, data }));
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "read_archive", arguments: { id: "a" } });
    expect(result.structuredContent).toEqual(data);
    expect(await readdir(folder)).toEqual([]);
  } finally {
    await mcp.close();
  }
});

test("an image reaches the model as an image block, not as offloaded JSON", async () => {
  const data = Buffer.alloc(32 * 1024, 7).toString("base64");
  const described = { file: "bug", content: { kind: "image", mimeType: "image/webp" } };
  const mcp = await connected(
    answer({ success: true, data: described, image: { data, mimeType: "image/webp" } }),
  );
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "read_file", arguments: { file: "bug" } });
    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify(described) },
      { type: "image", data, mimeType: "image/webp" },
    ]);
    expect(await readdir(folder)).toEqual([]);
  } finally {
    await mcp.close();
  }
});

test("a download writes the bytes inside the folder and returns only the path", async () => {
  const bytes = Buffer.from("%PDF-1.7 report");
  const attachmentId = "7c1e3b52-9a4d-4f60-8e2b-1d0c9f8a7b63";
  const metadata = { filename: "../Q3 report?.pdf", size: bytes.length };
  const mcp = await connected(
    answer({
      success: true,
      data: metadata,
      download: { id: attachmentId, filename: metadata.filename, base64: bytes.toString("base64") },
    }),
  );
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({
      name: "download_file",
      arguments: { file: "report" },
    });
    const path = `.substrate/files/${binding.turnId}/${attachmentId}-_Q3 report_.pdf`;
    expect(result.structuredContent).toEqual({ ...metadata, path });
    expect(text(result)).not.toContain(bytes.toString("base64"));
    expect(await readFile(join(folder, path))).toEqual(bytes);
  } finally {
    await mcp.close();
  }
});

test("the provider can read files only from the active lease folder", async () => {
  await writeFile(join(folder, "report.txt"), "report");
  let read: ToolCall<TestBinding>["readFile"];
  const mcp = await connected(async (call) => {
    read = call.readFile;
    const file = await read!("report.txt", 6);
    return {
      success: true,
      data: { filename: file.filename, text: new TextDecoder().decode(file.bytes) },
    };
  });
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "read_file", arguments: { file: "report" } });
    expect(result.structuredContent).toEqual({ filename: "report.txt", text: "report" });
    mcp.lease.unbind();
    expect(() => read!("report.txt", 6)).toThrow("inactive turn");
  } finally {
    await mcp.close();
  }
});

test("the provider reads files from the session's working folder too", async () => {
  const project = await mkdtemp(join(tmpdir(), "opencode", "mcp-project-"));
  await writeFile(join(project, "clip.mp4"), "video");
  const mcp = await connected(
    async (call) => {
      const file = await call.readFile!(join(project, "clip.mp4"), 5);
      return { success: true, data: { filename: file.filename } };
    },
    leaseOptions({ workingFolder: project }),
  );
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "read_file", arguments: { file: "clip" } });
    expect(result.structuredContent).toEqual({ filename: "clip.mp4" });
  } finally {
    await mcp.close();
    await rm(project, { recursive: true, force: true });
  }
});

test("failed calls are logged with redacted codes and session identity", async () => {
  const entries: { event: string; fields: Record<string, string | number | boolean | null> }[] = [];
  const tools = testToolProvider(async (call) => {
    if (call.tool === "list_projects") throw new Error("Workspace API answered HTTP 502.");
    return { success: false, error: { code: "NOT_FOUND", message: "Private record title." } };
  });
  const host = await runLifecycle(
    createStartupMcp(tools.provider, {
      log: (event, fields) => entries.push({ event, fields }),
    }),
  );
  const lease = host.issue(leaseOptions());
  const { url, token } = await runLifecycle(lease.http());
  const client = new Client({ name: "mcp-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  try {
    lease.bind(turn);
    await client.callTool({ name: "list_projects", arguments: {} });
    await client.callTool({ name: "delete_record", arguments: { recordId: "p" } });
    const session = { organizationId: "org-a", agentId, sessionId: "session-a" };
    expect(entries).toEqual([
      {
        event: "mcp.tool.failed",
        fields: {
          level: "error",
          tool: "list_projects",
          turnId: binding.turnId,
          ms: expect.any(Number),
          code: "unknown",
          ...session,
        },
      },
      {
        event: "mcp.tool.rejected",
        fields: {
          level: "warn",
          tool: "delete_record",
          turnId: binding.turnId,
          ms: expect.any(Number),
          code: "NOT_FOUND",
          ...session,
        },
      },
    ]);
  } finally {
    await client.close();
    await runLifecycle(host.close());
  }
});

test("diagnostics count operations once behind execute and keep successful payloads private", async () => {
  const entries: { event: string; fields: Record<string, string | number | boolean | null> }[] = [];
  const tools = testToolProvider(async () => ({
    success: true,
    data: { private: "synthetic-output-secret" },
  }));
  const host = await runLifecycle(
    createStartupMcp(
      { ...tools.provider, discovery },
      { log: (event, fields) => entries.push({ event, fields }) },
    ),
  );
  const lease = host.issue(leaseOptions());
  try {
    lease.bind(turn);
    await lease.endpoint!.call("run", { name: "list_projects", input: {} });
    expect(entries).toEqual([
      {
        event: "mcp.tool.succeeded",
        fields: {
          level: "info",
          tool: "list_projects",
          turnId: binding.turnId,
          sessionId: "session-a",
          organizationId: "org-a",
          agentId,
          ms: expect.any(Number),
        },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain("synthetic-output-secret");
  } finally {
    await runLifecycle(host.close());
  }
});

test("diagnostics count application success once when output handling fails", async () => {
  const entries: { event: string; fields: Record<string, string | number | boolean | null> }[] = [];
  const tools = testToolProvider(async () => ({
    success: true,
    data: { filename: "synthetic-output.txt" },
    download: {
      id: "../invalid-output-id",
      filename: "synthetic-output.txt",
      base64: Buffer.from("synthetic-private-content").toString("base64"),
    },
  }));
  const host = await runLifecycle(
    createStartupMcp(tools.provider, {
      log: (event, fields) => entries.push({ event, fields }),
    }),
  );
  const lease = host.issue(leaseOptions());
  try {
    lease.bind(turn);
    const result = await lease.endpoint!.call("download_file", { file: "synthetic-output" });
    expect(result.isError).toBe(true);
    expect(tools.calls).toHaveLength(1);
    expect(entries.map((entry) => entry.event)).toEqual([
      "mcp.tool.succeeded",
      "mcp.tool.output-failed",
    ]);
    expect(JSON.stringify(entries)).not.toContain("synthetic-private-content");
    expect(entries.every((entry) => entry.fields.turnId === binding.turnId)).toBe(true);
  } finally {
    await runLifecycle(host.close());
  }
});

test("a failing logger does not replace rejected or unavailable tool results", async () => {
  const tools = testToolProvider(async (call) => {
    if (call.tool === "list_projects") throw new Error("provider offline");
    return { success: false, error: { code: "NOT_FOUND", message: "Missing record." } };
  });
  let logAttempts = 0;
  const host = await runLifecycle(
    createStartupMcp(tools.provider, {
      log: () => {
        logAttempts++;
        throw new Error("logger offline");
      },
    }),
  );
  const lease = host.issue(leaseOptions());
  try {
    lease.bind(turn);
    const rejected = await lease.endpoint!.call("delete_record", { recordId: "missing" });
    expect(rejected.isError).toBe(true);
    expect(JSON.parse(rejected.content[0].text)).toEqual({
      code: "NOT_FOUND",
      message: "Missing record.",
      hint: testHint("NOT_FOUND"),
    });
    const unavailable = await lease.endpoint!.call("list_projects", {});
    expect(unavailable.isError).toBe(true);
    expect(unavailable.content[0].text).toContain("unavailable");
    expect(unavailable.content[0].text).not.toContain("logger offline");
    expect(logAttempts).toBe(2);
  } finally {
    await runLifecycle(host.close());
  }
});

test("provider errors reach the agent with their fields and the provider's hint", async () => {
  const requestId = "5f0c3a2e-7b1d-4e6f-9a8b-0c1d2e3f4a5b";
  const mcp = await connected(
    answer({
      success: false,
      error: { code: "APPROVAL_PENDING", message: "Waiting for owner approval.", requestId },
    }),
  );
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({
      name: "delete_record",
      arguments: { recordId: "p" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.parse(text(result))).toEqual({
      code: "APPROVAL_PENDING",
      message: "Waiting for owner approval.",
      requestId,
      hint: testHint("APPROVAL_PENDING"),
    });
    const tools = new Map((await mcp.client.listTools()).tools.map((tool) => [tool.name, tool]));
    expect(tools.get("delete_record")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
  } finally {
    await mcp.close();
  }
});

test("a provider that throws makes the operation unavailable", async () => {
  const mcp = await connected(async () => {
    throw new Error("down");
  });
  try {
    mcp.lease.bind(turn);
    const result = await mcp.client.callTool({ name: "list_projects", arguments: {} });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("unavailable");
  } finally {
    await mcp.close();
  }
});

test("loopback MCP rejects revoked, browser and rebound requests", async () => {
  const host = await runLifecycle(createStartupMcp(testToolProvider().provider));
  const lease = host.issue(leaseOptions());
  const { url, token } = await runLifecycle(lease.http());
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const forbidden = await fetch(url, {
      method: "POST",
      headers: { ...headers, Origin: "https://evil.example" },
      body: "{}",
    });
    expect(forbidden.status).toBe(403);
    const rebound = await fetch(url, {
      method: "POST",
      headers: { ...headers, Host: "evil.example" },
      body: "{}",
    });
    expect(rebound.status).toBe(403);
    const anonymous = await fetch(url, { method: "POST", body: "{}" });
    expect(anonymous.status).toBe(401);
    lease.revoke();
    const revoked = await fetch(url, { method: "POST", headers, body: "{}" });
    expect(revoked.status).toBe(401);
  } finally {
    await runLifecycle(host.close());
  }
});

test("a lease never expires under a bound turn and expires only after it stays unbound", async () => {
  const host = await runLifecycle(
    createStartupMcp(testToolProvider().provider, { leaseTtlMs: 60_000 }),
  );
  const lease = host.issue(leaseOptions());
  const { url, token } = await runLifecycle(lease.http());
  const client = new Client({ name: "mcp-test", version: "1" });
  const start = Date.now();
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    lease.bind(turn);
    setSystemTime(start + 120_000);
    expect((await client.callTool({ name: "list_projects", arguments: {} })).isError).toBeFalsy();
    lease.unbind();
    setSystemTime(start + 240_000);
    const expired = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: "{}",
    });
    expect(expired.status).toBe(401);
  } finally {
    setSystemTime();
    await client.close();
    await runLifecycle(host.close());
  }
});

test("a lease with the agent's name serves the provider's server for that agent", async () => {
  const tools = testToolProvider();
  const host = await runLifecycle(
    createStartupMcp({
      ...tools.provider,
      serverFor: ({ agentName, organizationId, organizationName }) => ({
        ...testServer,
        title: `Test · ${agentName}`,
        description: `${agentName} in ${organizationName ?? organizationId}.`,
        instructions: `This is ${agentName}. ${testServer.instructions}`,
      }),
    }),
  );
  const serverOf = async (options: McpLeaseOptions) => {
    const lease = await runLifecycle(host.issue(options).http());
    const client = new Client({ name: "mcp-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(lease.url), {
        requestInit: { headers: { Authorization: `Bearer ${lease.token}` } },
      }),
    );
    try {
      return { info: client.getServerVersion(), instructions: client.getInstructions() };
    } finally {
      await client.close();
    }
  };
  try {
    expect(
      (await serverOf(leaseOptions({ agentName: "Scout", organizationName: "Acme" }))).info,
    ).toMatchObject({ description: "Scout in Acme." });
    expect(await serverOf(leaseOptions({ agentName: "Scout" }))).toEqual({
      info: {
        name: testServer.name,
        version: testServer.version,
        title: "Test · Scout",
        description: "Scout in org-a.",
      },
      instructions: `This is Scout. ${testServer.instructions}`,
    });
    expect(await serverOf(leaseOptions())).toEqual({
      info: { name: testServer.name, version: testServer.version },
      instructions: testServer.instructions,
    });
  } finally {
    await runLifecycle(host.close());
  }
});

test("MCP rejects malformed authorization without accepting bare tokens or crashing", async () => {
  const host = await runLifecycle(createStartupMcp(testToolProvider().provider));
  const lease = await runLifecycle(host.issue(leaseOptions()).http());
  try {
    for (const authorization of [lease.token, `Bearer ${"é".repeat(64)}`, `Basic ${lease.token}`]) {
      const response = await fetch(lease.url, {
        method: "POST",
        headers: { Authorization: authorization },
        body: "{}",
      });
      expect(response.status).toBe(401);
    }
  } finally {
    await runLifecycle(host.close());
  }
});
