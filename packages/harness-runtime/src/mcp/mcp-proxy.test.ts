import type { McpCredentialRequest, McpCredentials } from "@substrate/contracts/harness-runtime";

import { runLifecycle } from "../native.ts";
import { createMcpProxy, type McpProxyRoute } from "./mcp-proxy.ts";
import { afterEach, expect, test } from "bun:test";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A remote MCP server that records what it receives. */
async function upstream(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const seen: { url: string; authorization?: string; team?: string }[] = [];
  const server = createServer((request, response) => {
    seen.push({
      url: request.url ?? "",
      authorization: request.headers.authorization,
      team: request.headersDistinct["x-team"]?.[0],
    });
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: a TCP listener reports an AddressInfo.
  const { port } = server.address() as { port: number };
  cleanups.push(() => new Promise((resolve) => server.close(() => resolve())));
  return { seen, origin: `http://127.0.0.1:${port}` };
}

async function proxy(credentials: (request: McpCredentialRequest) => McpCredentials) {
  const requests: McpCredentialRequest[] = [];
  const created = await runLifecycle(
    createMcpProxy(async (request) => {
      requests.push(request);
      return credentials(request);
    }),
  );
  cleanups.push(() => runLifecycle(created.close()));
  return { proxy: created, requests };
}

const route = (url: string, overrides: Partial<McpProxyRoute> = {}): McpProxyRoute => ({
  organizationId: "org-a",
  connectionId: "linear",
  revision: 7,
  name: "Linear",
  transport: "http",
  url,
  headers: { "X-Team": "eng" },
  ...overrides,
});

const call = (lease: { url: string; token: string }, extra: Record<string, string> = {}) =>
  fetch(lease.url, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
    headers: {
      authorization: `Bearer ${lease.token}`,
      "content-type": "application/json",
      ...extra,
    },
  });

const ready = (token: string): McpCredentials => ({
  status: "ready",
  headers: { Authorization: `Bearer ${token}` },
  environment: {},
});

test("the proxy adds the connection's credentials and plain headers upstream", async () => {
  const remote = await upstream((_request, response) => {
    response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "s-1" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: 7, result: { tools: [] } }));
  });
  const f = await proxy(() => ready("vault-token"));
  const lease = f.proxy.issue(route(`${remote.origin}/mcp`));
  const response = await call(lease);
  expect(response.status).toBe(200);
  expect(response.headers.get("mcp-session-id")).toBe("s-1");
  expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 7, result: { tools: [] } });
  expect(remote.seen).toEqual([{ url: "/mcp", authorization: "Bearer vault-token", team: "eng" }]);
  await call(lease);
  expect(f.requests).toEqual([{ organizationId: "org-a", connectionId: "linear", revision: 7 }]);
});

test("vault and upstream failures return an empty 502 without exposing error details", async () => {
  const remote = await upstream((_request, response) => response.destroy());
  const vault = await proxy(() => {
    throw new Error("private vault details");
  });
  const connected = await proxy(() => ready("vault-token"));
  for (const f of [vault, connected]) {
    const response = await call(f.proxy.issue(route(`${remote.origin}/mcp`)));
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("");
  }
  expect(remote.seen).toHaveLength(1);
});

test("each new token rejection refreshes credentials and retries the request once", async () => {
  let valid = "fresh";
  const remote = await upstream((request, response) => {
    if (request.headers.authorization !== `Bearer ${valid}`) {
      response.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="x"' }).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
  const f = await proxy((request) => ready(request.refresh ? valid : "stale"));
  const lease = f.proxy.issue(route(`${remote.origin}/mcp`));
  expect((await call(lease)).status).toBe(200);
  valid = "renewed";
  expect((await call(lease)).status).toBe(200);
  expect(remote.seen.map((entry) => entry.authorization)).toEqual([
    "Bearer stale",
    "Bearer fresh",
    "Bearer fresh",
    "Bearer renewed",
  ]);
  expect(f.requests.map((request) => request.refresh)).toEqual([undefined, true, true]);
});

test("requests that the server rejects together share one credential refresh", async () => {
  const bothRejected = Promise.withResolvers<void>();
  let stale = 0;
  const remote = await upstream((request, response) => {
    if (request.headers.authorization === "Bearer fresh") {
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
      return;
    }
    // The refresh ends only after the proxy has had time to read the second rejection.
    if (++stale === 2) response.on("finish", () => setTimeout(bothRejected.resolve, 100));
    response.writeHead(401).end();
  });
  const refreshes: McpCredentialRequest[] = [];
  const created = await runLifecycle(
    createMcpProxy(async (request) => {
      if (!request.refresh) return ready("stale");
      refreshes.push(request);
      await bothRejected.promise;
      return ready("fresh");
    }),
  );
  cleanups.push(() => runLifecycle(created.close()));
  const lease = created.issue(route(`${remote.origin}/mcp`));
  const responses = await Promise.all([call(lease), call(lease)]);
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  expect(refreshes).toHaveLength(1);
});

test("a connection that needs sign-in answers with a JSON-RPC error, never an OAuth challenge", async () => {
  const remote = await upstream((_request, response) => {
    response.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="x"' }).end();
  });
  const f = await proxy((request) =>
    request.refresh ? { status: "sign-in-required" } : ready("expired"),
  );
  const response = await call(f.proxy.issue(route(`${remote.origin}/mcp`)));
  expect(response.status).toBe(200);
  expect(response.headers.get("www-authenticate")).toBeNull();
  expect(await response.json()).toMatchObject({
    jsonrpc: "2.0",
    id: 7,
    error: { code: -32001, message: expect.stringContaining("Linear") },
  });
});

test("requests without the route's token, from a browser, or after revoke are refused", async () => {
  const remote = await upstream((_request, response) => response.writeHead(200).end("{}"));
  const f = await proxy(() => ready("vault-token"));
  const lease = f.proxy.issue(route(`${remote.origin}/mcp`));
  expect((await call({ url: lease.url, token: "0".repeat(64) })).status).toBe(401);
  expect((await call(lease, { origin: "https://evil.example" })).status).toBe(403);
  lease.revoke();
  expect((await call(lease)).status).toBe(404);
  expect(remote.seen).toEqual([]);
});

test("revoking a route aborts an upstream call already using its cached token", async () => {
  const started = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  let calls = 0;
  const remote = await upstream((_request, response) => {
    if (++calls === 1) {
      response.writeHead(200).end("{}");
      return;
    }
    response.on("close", aborted.resolve);
    started.resolve();
  });
  const f = await proxy(() => ready("old-grant"));
  const lease = f.proxy.issue(route(`${remote.origin}/mcp`));
  await (await call(lease)).text();
  const pending = call(lease).then((response) => response.status);
  await started.promise;
  lease.revoke();
  await aborted.promise;
  expect(await pending).toBe(503);
  expect((await call(lease)).status).toBe(404);
});

test("a legacy SSE stream's endpoint is rewritten so messages go through the proxy", async () => {
  const remote = await upstream((request, response) => {
    if (request.method === "GET") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end("event: endpoint\ndata: /messages?session=abc\n\n");
      return;
    }
    response.writeHead(202).end();
  });
  const f = await proxy(() => ready("vault-token"));
  const lease = f.proxy.issue(route(`${remote.origin}/sse`, { transport: "sse" }));
  const stream = await fetch(lease.url, { headers: { authorization: `Bearer ${lease.token}` } });
  const text = await stream.text();
  const endpoint = /data: (.+)/.exec(text)?.[1] ?? "";
  expect(endpoint).toBe(`${lease.url}/~/messages?session=abc`);
  expect((await call({ url: endpoint, token: lease.token })).status).toBe(202);
  expect(remote.seen.map((entry) => [entry.url, entry.authorization])).toEqual([
    ["/sse", "Bearer vault-token"],
    ["/messages?session=abc", "Bearer vault-token"],
  ]);
});

test("a legacy SSE stream keeps a character whose bytes arrive in two chunks", async () => {
  const message = Buffer.from('event: message\ndata: {"name":"Café"}\n\n');
  const split = message.indexOf(Buffer.from("é")) + 1;
  const remote = await upstream((_request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(message.subarray(0, split));
    setTimeout(() => response.end(message.subarray(split)), 50);
  });
  const f = await proxy(() => ready("vault-token"));
  const lease = f.proxy.issue(route(`${remote.origin}/sse`, { transport: "sse" }));
  const stream = await fetch(lease.url, { headers: { authorization: `Bearer ${lease.token}` } });
  expect(await stream.text()).toBe(message.toString("utf8"));
});

test("a legacy SSE upstream error terminates the client stream", async () => {
  const connected = Promise.withResolvers<ServerResponse>();
  const remote = await upstream((_request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write("event: endpoint\ndata: /messages?session=abc\n\n");
    connected.resolve(response);
  });
  const f = await proxy(() => ready("vault-token"));
  const lease = f.proxy.issue(route(`${remote.origin}/sse`, { transport: "sse" }));
  const stream = await fetch(lease.url, { headers: { authorization: `Bearer ${lease.token}` } });
  const reader = stream.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toBe(
    `event: endpoint\ndata: ${lease.url}/~/messages?session=abc\n\n`,
  );
  (await connected.promise).destroy();
  const failed = await reader.read().then(
    () => false,
    () => true,
  );
  expect(failed).toBe(true);
});
