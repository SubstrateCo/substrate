import { createSafeFetch } from "./egress";
import { failure } from "./test-support";
import { expect, test } from "bun:test";
import type { LookupAddress } from "node:dns";
import { EventEmitter } from "node:events";
import { request, type RequestOptions } from "node:https";
import { createServer } from "node:net";
import { PassThrough } from "node:stream";

function fixture(
  input: {
    addresses?: string[];
    status?: number;
    headers?: Record<string, string>;
    body?: string;
  } = {},
) {
  const requests: Array<{ url: URL; options: RequestOptions }> = [];
  let lookups = 0;
  const fetch = createSafeFetch({
    lookup: async () => {
      lookups++;
      return (input.addresses ?? ["8.8.8.8"]).map((address) => ({ address, family: 4 }));
    },
    request: (url, options, callback) => {
      requests.push({ url, options });
      const req = new EventEmitter();
      return Object.assign(req, {
        end: () => {
          queueMicrotask(() => {
            const response = Object.assign(new PassThrough(), {
              statusCode: input.status ?? 200,
              headers: input.headers ?? { "content-type": "application/json" },
            });
            callback(response);
            response.end(input.body ?? "{}");
          });
        },
      });
    },
  });
  return { fetch, requests, lookups: () => lookups };
}

test("public DNS is resolved once and pinned without changing TLS hostname", async () => {
  const upstream = fixture();
  expect(await (await upstream.fetch("https://tools.example.com/mcp", {})).json()).toEqual({});
  expect(upstream.lookups()).toBe(1);
  expect(upstream.requests).toHaveLength(1);
  const { url, options } = upstream.requests[0]!;
  expect(url.hostname).toBe("tools.example.com");
  expect(options.agent).toBe(false);
  expect(options.family).toBe(4);
  let pinned:
    | { error: NodeJS.ErrnoException | null; address: string | LookupAddress[]; family?: number }
    | undefined;
  options.lookup!("tools.example.com", { family: 4 }, (error, address, family) => {
    pinned = { error, address, family };
  });
  expect(pinned).toEqual({ error: null, address: "8.8.8.8", family: 4 });
  expect(upstream.lookups()).toBe(1);
});

test("pinned egress preserves the MCP call routing headers required by Gmail", async () => {
  const upstream = fixture();
  const headers = {
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/call",
    "mcp-name": "list_labels",
  };
  await upstream.fetch("https://gmailmcp.googleapis.com/mcp/v1", { method: "POST", headers });
  expect(upstream.requests[0]?.options.headers).toMatchObject(headers);
});

test("pre-aborted egress skips DNS and sockets", async () => {
  const upstream = fixture();
  const result = upstream.fetch("https://tools.example.com/mcp", { signal: AbortSignal.abort() });
  expect(await failure(result)).toMatchObject({ code: "timeout" });
  expect(upstream.lookups()).toBe(0);
  expect(upstream.requests).toHaveLength(0);
});

test("aborting during DNS releases capacity and ignores late answers", async () => {
  const endpoint = "https://tools.example.com/mcp";
  const dns = Promise.withResolvers<LookupAddress[]>();
  const controller = new AbortController();
  let sockets = 0;
  const fetch = createSafeFetch({
    lookup: () => dns.promise,
    request: () => {
      sockets++;
      throw new Error("Unexpected request");
    },
  });
  const pending = Array.from({ length: 32 }, () =>
    failure(fetch(endpoint, { signal: controller.signal })),
  );
  controller.abort();
  const errors = await Promise.all(pending);
  expect(errors.every((error) => error.message.includes("timeout"))).toBe(true);
  dns.resolve([{ address: "8.8.8.8", family: 4 }]);
  expect((await fixture().fetch(endpoint, {})).status).toBe(200);
  expect(sockets).toBe(0);
});

test("interactive streams hold shared egress permits until failure or cancellation", async () => {
  const endpoint = "https://tools.example.com/mcp";
  const requests: EventEmitter[] = [];
  const fetch = createSafeFetch({
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    request: (_url, _options, callback) => {
      const request = new EventEmitter();
      requests.push(request);
      return Object.assign(request, {
        end: () =>
          callback(
            Object.assign(new PassThrough(), {
              statusCode: 200,
              headers: { "content-type": "text/event-stream" },
            }),
          ),
      });
    },
  });
  const open = () => fetch(endpoint, { method: "POST" }, true);
  const streams = await Promise.all(Array.from({ length: 32 }, open));
  const other = fixture();
  try {
    expect(await failure(other.fetch(endpoint, {}))).toMatchObject({ code: "concurrency" });
    expect(other.lookups()).toBe(0);
    requests.pop()!.emit("error", new Error("socket failed"));
    expect(await failure(streams.pop()!.text())).toMatchObject({ code: "stream" });
    streams.push(await open());
    expect(await failure(other.fetch(endpoint, {}))).toMatchObject({ code: "concurrency" });
    await streams.pop()!.body!.cancel();
    expect((await other.fetch(endpoint, {})).status).toBe(200);
  } finally {
    await Promise.all(streams.map((response) => response.body!.cancel()));
  }
});

test("mixed public/private DNS answers cause zero socket requests", async () => {
  const upstream = fixture({ addresses: ["8.8.8.8", "169.254.169.254"] });
  expect(await failure(upstream.fetch("https://tools.example.com/mcp", {}))).toMatchObject({
    code: "destination",
  });
  expect(upstream.requests).toHaveLength(0);
});

test("a redirect never sends credentials to another hop", async () => {
  const upstream = fixture({ status: 307, headers: { location: "https://evil.example/mcp" } });
  expect(
    await failure(
      upstream.fetch("https://tools.example.com/mcp", {
        headers: { authorization: "Bearer private-secret" },
      }),
    ),
  ).toMatchObject({ code: "redirect" });
  expect(upstream.requests).toHaveLength(1);
  expect(upstream.requests[0]!.url.hostname).toBe("tools.example.com");
});

test.each([
  { headers: { "content-length": "2097153" } },
  { body: "x".repeat(2 * 1024 * 1024 + 1) },
])("response bytes are capped before exposure", async (input) => {
  const upstream = fixture(input);
  expect(await failure(upstream.fetch("https://tools.example.com/mcp", {}))).toMatchObject({
    code: "response_size",
  });
  expect(upstream.requests).toHaveLength(1);
});

test("oversized request bodies cause zero DNS or socket work", async () => {
  const upstream = fixture();
  expect(
    await failure(
      upstream.fetch("https://tools.example.com/mcp", {
        method: "POST",
        body: "x".repeat(128 * 1024 + 1),
      }),
    ),
  ).toMatchObject({ code: "request_size" });
  expect(upstream.lookups()).toBe(0);
  expect(upstream.requests).toHaveLength(0);
});

test("interactive SSE exposes the prompt before EOF and closes on a cumulative byte overflow", async () => {
  const response = Object.assign(new PassThrough(), {
    statusCode: 200,
    headers: { "content-type": "text/event-stream" },
  });
  const fetch = createSafeFetch({
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    request: (_url, _options, callback) =>
      Object.assign(new EventEmitter(), {
        end: () => {
          callback(response);
          response.write("data: prompt\n\n");
        },
      }),
  });
  const result = await fetch("https://tools.example.com/mcp", { method: "POST" }, true);
  const reader = result.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: prompt\n\n");
  response.write(Buffer.alloc(2 * 1024 * 1024));
  expect(await failure(reader.read())).toMatchObject({ code: "stream" });
  expect(response.destroyed).toBe(true);
});

test("Bun's native HTTPS path uses the gateway's pinned lookup instead of resolving the URL again", async () => {
  let connected = false;
  let nativeLookups = 0;
  const pinnedAddresses: Array<string | LookupAddress[]> = [];
  const server = createServer((socket) => {
    connected = true;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Node returns a TCP address or a pipe name; this fixture binds TCP only.
  if (!address || typeof address === "string") throw new Error("Expected a TCP address.");
  const fetch = createSafeFetch({
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    request: (url, options, callback) =>
      request(
        url,
        {
          ...options,
          signal: AbortSignal.timeout(2000),
          lookup: (hostname, lookupOptions, next) => {
            nativeLookups++;
            options.lookup!(hostname, lookupOptions, (error, pinned, family) => {
              pinnedAddresses.push(pinned);
              // This test-only adapter maps the approved route to its recording TCP socket.
              next(error, "127.0.0.1", family);
            });
          },
        },
        callback,
      ),
  });
  try {
    expect(
      await failure(fetch(`https://pin-verification.invalid:${address.port}/mcp`, {})),
    ).toMatchObject({ code: "network" });
    expect(nativeLookups).toBe(1);
    expect(pinnedAddresses).toEqual(["8.8.8.8"]);
    expect(connected).toBe(true);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
