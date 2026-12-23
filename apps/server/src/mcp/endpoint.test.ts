import { externalInstructions } from "@substrate/contracts/external-assistants/guidance";
import type { JsonValue } from "@substrate/contracts/json";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { Committed } from "@substrate/database";
import { externalAssistantSetup } from "@substrate/database/external-assistants";

import { externalAssistantRepositories } from "../../../../packages/database/src/features/external-assistants/identity/committed";
import { assistantSettings } from "../../../../packages/database/src/features/external-assistants/identity/test-support";
import { externalAssistant } from "../../../../packages/database/src/features/external-assistants/inbox/test-support";
import { externalAssistants } from "../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../packages/database/src/testing/database/database";
import { allowRateLimiter } from "../shared/rate-limit/test-support";
import { testKeyIssuer } from "../v1/external-assistants/test-support";
import { createSharpImageCodec } from "../v1/files/images/image";
import { memoryStorage } from "../v1/mcp/test-support";
import { createExternalMcpRoutes } from "./endpoint";
import { createExternalMcpService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

const f = setupDatabase();

function endpoint() {
  const published: Committed<unknown>[] = [];
  const counts = { authentications: 0 };
  const service = createExternalMcpService({
    db: f.db,
    publish: async (committed) => {
      published.push(committed);
      return committed.result;
    },
    storage: memoryStorage(),
    images: createSharpImageCodec(),
    apiURL: "https://api.example.test",
  });
  const counted = {
    ...service,
    authenticate: (key: string, pathAssistantId?: string) => {
      counts.authentications++;
      return service.authenticate(key, pathAssistantId);
    },
  };
  return {
    app: new Hono().route("/mcp", createExternalMcpRoutes(counted, allowRateLimiter)),
    published,
    counts,
  };
}

const issueToAlice = testKeyIssuer(f.db);

/** Issues alice's assistant a key as the settings service does: the plugin creates it, we bind it. */
async function issueKey(assistantId: string) {
  const created = await issueToAlice({ userId: "alice", assistantId });
  return (await externalAssistantRepositories(f.db)("alice", f.orgA).bindKey(assistantId, created))
    .result;
}

/** A well-formed key that no one issued. */
const unknownKey = `sbx_${"A".repeat(64)}`;

async function connected() {
  const assistant = await externalAssistant(f);
  const { key } = await issueKey(assistant.id);
  return { assistant, key, ...endpoint() };
}

type App = ReturnType<typeof endpoint>["app"];

/** JSON-RPC params or tool arguments. */
type JsonFields = Record<string, JsonValue>;

function post(
  app: App,
  headers: Record<string, string>,
  method: string,
  params: JsonFields = {},
  path = "/mcp",
) {
  return app.request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function rpc<T extends z.ZodType>(
  app: App,
  key: string,
  method: string,
  params: JsonFields,
  result: T,
  path = "/mcp",
): Promise<z.output<T>> {
  const response = await post(app, { Authorization: `Bearer ${key}` }, method, params, path);
  expect(response.status).toBe(200);
  return result.parse(z.object({ result: z.unknown() }).parse(await response.json()).result);
}

const toolResult = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string() })),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
});
const toolList = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.record(z.string(), z.unknown()),
    }),
  ),
});

const callTool = (app: App, key: string, name: string, args: JsonFields = {}, path = "/mcp") =>
  rpc(app, key, "tools/call", { name, arguments: args }, toolResult, path);

const initializeParams = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test", version: "1" },
};
const initializeResult = z.object({
  serverInfo: z.object({ name: z.string() }),
  capabilities: z.record(z.string(), z.unknown()),
  instructions: z.string(),
});

const errorText = (result: z.output<typeof toolResult>) => {
  expect(result.isError).toBe(true);
  return result.content[0]!.text;
};

test("requests without a live key are refused with 401", async () => {
  const { app, assistant, key } = await connected();
  const replacement = await issueKey(assistant.id);
  const attempts: Record<string, string>[] = [
    {},
    { Authorization: `Bearer ${unknownKey}` },
    // Replaced by the second key.
    { Authorization: `Bearer ${key}` },
  ];
  for (const headers of attempts) {
    const response = await post(app, headers, "tools/list");
    expect(response.status).toBe(401);
    // The legacy path is key-only: it names no protected-resource metadata.
    expect(response.headers.get("WWW-Authenticate")).toBe(
      headers.Authorization ? 'Bearer error="invalid_token"' : "Bearer",
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(
    (await rpc(app, replacement.key, "tools/list", {}, toolList)).tools.length,
  ).toBeGreaterThan(0);
});

test("a browser request is refused, and only POST is served", async () => {
  const { app, key } = await connected();
  const browser = await post(
    app,
    { Authorization: `Bearer ${key}`, Origin: "https://evil.example" },
    "tools/list",
  );
  expect(browser.status).toBe(403);
  const get = await app.request("/mcp", { headers: { Authorization: `Bearer ${key}` } });
  expect(get.status).toBe(405);
});

test("initialize serves the authenticated assistant's complete workspace guidance", async () => {
  const { app, key, assistant } = await connected();
  const setup = await externalAssistantSetup(f.db, assistant.identity);
  expect(setup).not.toBeNull();
  const result = await rpc(app, key, "initialize", initializeParams, initializeResult);
  expect(result.serverInfo.name).toBe("substrate");
  expect(result.capabilities).toEqual({ tools: {} });
  expect(result.instructions).toBe(externalInstructions(setup!));
});

test("tools/list offers the direct tools, search and execute, each with a flat object input", async () => {
  const { app, key } = await connected();
  const { tools } = await rpc(app, key, "tools/list", {}, toolList);
  expect(tools.map((tool) => tool.name).sort()).toEqual(
    [
      "acknowledge_item",
      "complete_upload",
      "configure_receiving",
      "create_upload",
      "execute",
      "get_file_url",
      "get_inbox",
      "get_item_context",
      "get_overview",
      "get_skill",
      "list_subscriptions",
      "reply",
      "search",
      "subscribe",
      "unsubscribe",
      "update_subscription",
    ].sort(),
  );
  for (const tool of tools) {
    expect(tool.description.length).toBeGreaterThan(0);
    expect(tool.inputSchema.type).toBe("object");
    expect(tool.inputSchema).not.toHaveProperty("anyOf");
    expect(tool.inputSchema).not.toHaveProperty("oneOf");
  }
});

test("get_overview shows the assistant and its owner", async () => {
  const { app, key, assistant } = await connected();
  const result = await callTool(app, key, "get_overview");
  expect(result.isError).toBeUndefined();
  expect(result.structuredContent).toMatchObject({
    assistant: { id: assistant.id, actorId: assistant.actorId },
    owner: { actorId: f.alice, name: "Alice" },
  });
});

test("execute runs an allowed write, publishes its hints, and refuses a denied tool", async () => {
  const { app, key, published } = await connected();
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const created = await callTool(app, key, "execute", {
    name: "create_tasks",
    input: {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.entityId, title: "Draft notes" }],
    },
  });
  expect(created.structuredContent).toMatchObject({
    records: [{ detail: { title: "Draft notes" } }],
  });
  // The first call with a new key tells the owner's clients, once; then the write publishes.
  expect(published.map((committed) => committed.result)).toEqual([null, created.structuredContent]);
  expect(published[0]?.hints).toEqual([{ audience: realtimeKeys.user("alice"), domain: "agents" }]);
  const invalid = await callTool(app, key, "execute", {
    name: "create_tasks",
    input: { requestId: crypto.randomUUID(), records: [{ projectId: project.entityId }] },
  });
  expect(errorText(invalid)).toContain("input.records.0.title");
  const denied = await callTool(app, key, "execute", { name: "create_routine", input: {} });
  expect(errorText(denied)).toContain(
    "create_routine is not available to external assistants. The assistant's own platform schedules its work",
  );
  // Sharing uses workspace access even without an inbox item.
  const sharing = await callTool(app, key, "execute", {
    name: "share_record",
    input: {
      requestId: crypto.randomUUID(),
      recordId: project.entityId,
      actorId: f.bob,
      level: "view",
    },
  });
  expect(sharing.structuredContent).toMatchObject({ actorId: f.bob, level: "view" });
  // A deletion waits for the owner: a normal result with its status, not an error.
  const task = z
    .object({ records: z.array(z.object({ recordId: z.string() })) })
    .parse(created.structuredContent).records[0]!;
  const pending = await callTool(app, key, "execute", {
    name: "delete_records",
    input: { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.recordId] },
  });
  expect(pending.isError).toBeUndefined();
  expect(pending.structuredContent).toMatchObject({ status: "approval_pending" });
  const direct = await callTool(app, key, "execute", { name: "get_overview", input: {} });
  expect(errorText(direct)).toContain("Call it directly");
});

test("a tool of a disabled app reports the app before any input check", async () => {
  const { app, key } = await connected();
  // The fixture workspace has the interfaces app off; this input would also fail validation.
  const result = await callTool(app, key, "execute", {
    name: "create_interface",
    input: { definition: "not an interface" },
  });
  expect(JSON.parse(errorText(result))).toMatchObject({ code: "APP_DISABLED" });
});

test("search returns an operation's schema by name and never offers a denied tool", async () => {
  const { app, key } = await connected();
  const access = await callTool(app, key, "search", { name: "request_access" });
  expect(access.structuredContent).toMatchObject({ tool: { name: "request_access" } });
  const task = await callTool(app, key, "search", { subject: "task" });
  expect(task.structuredContent).toMatchObject({
    operations: expect.arrayContaining([
      { action: "create", name: "create_tasks", batchLimit: 100 },
      { action: "delete", name: "delete_records", approval: "owner", batchLimit: 100 },
    ]),
  });
  const exact = await callTool(app, key, "search", { name: "create_tasks" });
  expect(exact.structuredContent).toMatchObject({
    tool: {
      name: "create_tasks",
      inputSchema: { type: "object", properties: { records: expect.any(Object) } },
      outputSchema: { type: "object" },
    },
  });
  expect(errorText(await callTool(app, key, "search", { name: "create_routine" }))).toContain(
    "not available to external assistants",
  );
  const found = await callTool(app, key, "search", { query: "routine", limit: 8 });
  const { items } = z
    .object({ items: z.array(z.object({ name: z.string() })) })
    .parse(found.structuredContent);
  expect(items.map((item) => item.name).filter((name) => name.includes("routine"))).toEqual([]);
});

test("configure_receiving issues a signal URL on the server's base URL; the settings show it", async () => {
  const { app, key, assistant } = await connected();
  const result = await callTool(app, key, "configure_receiving", { signalUrl: true });
  expect(result.isError).toBeUndefined();
  expect(result.structuredContent).toMatchObject({
    signalUrlStatus: "active",
    pollAfterSeconds: 900,
  });
  expect(String(result.structuredContent?.signalUrl)).toMatch(
    /^https:\/\/api\.example\.test\/agent-signals\/[\w-]{43}$/,
  );
  const [listed] = await assistantSettings(f.db, "alice", f.orgA).list();
  expect(listed).toMatchObject({ id: assistant.id, connection: { signalUrl: "active" } });
  expect((await callTool(app, key, "get_overview")).structuredContent?.receiving).toEqual({
    signalUrl: "active",
  });
});

test("turning the assistant off stops its key at once", async () => {
  const { app, key, assistant } = await connected();
  expect((await rpc(app, key, "tools/list", {}, toolList)).tools.length).toBeGreaterThan(0);
  await assistantSettings(f.db, "alice", f.orgA).update({
    id: assistant.id,
    enabled: false,
  });
  expect((await post(app, { Authorization: `Bearer ${key}` }, "tools/list")).status).toBe(401);
});

const ownPath = (assistantId: string) => `/mcp/a/${assistantId}`;

/** Everything a caller sees of a response, to compare refusals. */
async function seen(response: Response) {
  return {
    status: response.status,
    body: await response.text(),
    headers: Object.fromEntries(response.headers.entries()),
  };
}

test("an assistant's own URL works with its key, and refuses every other credential alike", async () => {
  const { app, key, assistant } = await connected();
  const other = await externalAssistant(f, "alice", "Second");
  const owner = assistantSettings(f.db, "alice", f.orgA);
  const otherKey = (await issueKey(other.id)).key;
  const path = ownPath(assistant.id);
  expect((await rpc(app, key, "tools/list", {}, toolList, path)).tools.length).toBeGreaterThan(0);
  const unknown = await seen(
    await post(app, { Authorization: `Bearer ${unknownKey}` }, "tools/list", {}, path),
  );
  expect(unknown.status).toBe(401);
  // The assistant's own URL points OAuth clients at its protected-resource metadata.
  const metadata = `resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/mcp/a/${assistant.id}"`;
  expect(unknown.headers["www-authenticate"]).toBe(`Bearer ${metadata}, error="invalid_token"`);
  // A live key of another assistant learns no more than a key that never existed.
  const foreign = await post(app, { Authorization: `Bearer ${otherKey}` }, "tools/list", {}, path);
  expect(await seen(foreign)).toEqual(unknown);
  // A JWT-shaped token that no key matches is refused the same way.
  const token = await post(app, { Authorization: "Bearer a.b.c" }, "tools/list", {}, path);
  expect(await seen(token)).toEqual(unknown);
  // Without a credential, only the challenge differs: it reports no error.
  const missing = await seen(await post(app, {}, "tools/list", {}, path));
  expect(missing).toEqual({
    ...unknown,
    headers: { ...unknown.headers, "www-authenticate": `Bearer ${metadata}` },
  });
  await owner.update({ id: assistant.id, enabled: false });
  const off = await post(app, { Authorization: `Bearer ${key}` }, "tools/list", {}, path);
  expect(await seen(off)).toEqual(unknown);
  // The other assistant's key still works on its own URL.
  expect(
    (await rpc(app, otherKey, "tools/list", {}, toolList, ownPath(other.id))).tools.length,
  ).toBeGreaterThan(0);
});

test("another assistant's key on an assistant's URL marks nothing seen and announces nothing", async () => {
  const { app, assistant, published } = await connected();
  const other = await externalAssistant(f, "alice", "Second");
  const otherKey = (await issueKey(other.id)).key;
  const lastSeen = async () =>
    (
      await f.db
        .select({ at: externalAssistants.lastSeenAt })
        .from(externalAssistants)
        .where(eq(externalAssistants.userAgentId, other.id))
    )[0]!.at;
  const wrong = await post(
    app,
    { Authorization: `Bearer ${otherKey}` },
    "tools/list",
    {},
    ownPath(assistant.id),
  );
  expect(wrong.status).toBe(401);
  expect(await lastSeen()).toBeNull();
  expect(published).toEqual([]);
  // On its own URL the same key is the key's first contact.
  await rpc(app, otherKey, "tools/list", {}, toolList, ownPath(other.id));
  expect(await lastSeen()).toBeInstanceOf(Date);
  expect(published.flatMap((committed) => committed.hints)).toEqual([
    { audience: realtimeKeys.user("alice"), domain: "agents" },
  ]);
});

test("a path that cannot name an assistant is 404 before any key check", async () => {
  const { app, key, counts } = await connected();
  for (const id of ["not-a-uuid", "123", `${crypto.randomUUID()}x`]) {
    const response = await post(
      app,
      { Authorization: `Bearer ${key}` },
      "tools/list",
      {},
      `/mcp/a/${id}`,
    );
    expect(response.status).toBe(404);
  }
  expect(counts.authentications).toBe(0);
  const get = await app.request(ownPath(crypto.randomUUID()));
  expect(get.status).toBe(405);
});

test("the legacy /mcp path and the assistant's own URL answer the same", async () => {
  const { app, key, assistant } = await connected();
  const paths = ["/mcp", ownPath(assistant.id)];
  const answers = [];
  for (const path of paths)
    answers.push({
      initialize: await rpc(app, key, "initialize", initializeParams, initializeResult, path),
      tools: await rpc(app, key, "tools/list", {}, toolList, path),
      overview: (await callTool(app, key, "get_overview", {}, path)).structuredContent,
    });
  const [legacy, own] = answers;
  expect(own!.initialize).toEqual(legacy!.initialize);
  expect(own!.tools).toEqual(legacy!.tools);
  const sameTime = { time: expect.any(Object) };
  expect({ ...own!.overview, ...sameTime }).toEqual({ ...legacy!.overview, ...sameTime });
  // Either way, the assistant learns its own URL, on the server's configured base URL.
  expect(own!.overview).toMatchObject({
    assistant: { mcpUrl: `https://api.example.test/mcp/a/${assistant.id}` },
  });
});
