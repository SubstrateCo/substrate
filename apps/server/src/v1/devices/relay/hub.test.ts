import {
  deviceTunnelFrame,
  tunnelLimits,
  tunnelPath,
  type DeviceTunnelFrame,
} from "@substrate/contracts/device-api";

import { DeviceRelayHub } from "./hub";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function fixture() {
  const hub = new DeviceRelayHub();
  const deviceId = crypto.randomUUID();
  const sent: DeviceTunnelFrame[] = [];
  const closed: number[] = [];
  const socket = {
    send(data: string) {
      sent.push(deviceTunnelFrame.parse(JSON.parse(data)));
    },
    close(code: number) {
      closed.push(code);
    },
  };
  const tunnel = hub.open(deviceId, 1, hub.generation, socket)!;
  const request = () =>
    hub.proxy(deviceId, 1, new Request("http://relay.test/v1/descriptor"), "/v1/descriptor", {});
  return { hub, deviceId, sent, closed, socket, tunnel, request };
}

test("tunnel schemas reject platform credentials, extra headers, oversized decoded payloads and escaped paths", () => {
  const frame = {
    type: "request",
    id: crypto.randomUUID(),
    method: "POST",
    path: "/v1/auth/redeem",
    headers: {},
  };
  expect(
    deviceTunnelFrame.safeParse({ ...frame, headers: { cookie: "platform-session" } }).success,
  ).toBe(false);
  expect(
    deviceTunnelFrame.safeParse({
      ...frame,
      headers: { authorization: `Bearer sda_${"a".repeat(43)}` },
    }).success,
  ).toBe(false);
  expect(
    deviceTunnelFrame.safeParse({
      ...frame,
      body: Buffer.alloc(tunnelLimits.requestBytes + 1).toString("base64"),
    }).success,
  ).toBe(false);
  for (const path of [
    "https://other/v1/descriptor",
    "//other/v1/descriptor",
    "/v1/../api/auth",
    "/v1/%2e%2e/local/shutdown",
    "/v1/local/shutdown",
  ])
    expect(tunnelPath.safeParse(path).success).toBe(false);
});

test("superseding a device tunnel aborts its old requests without closing the replacement", async () => {
  const f = fixture();
  try {
    const waiting = f.request();
    await Promise.resolve();
    const replacement = f.hub.open(f.deviceId, 1, f.hub.generation, f.socket)!;
    expect((await waiting).status).toBe(503);
    expect(f.tunnel.abort.signal.aborted).toBe(true);
    f.hub.close(f.tunnel);
    expect(f.hub.connected(f.deviceId)).toBe(true);
    expect(replacement.abort.signal.aborted).toBe(false);
  } finally {
    f.hub.shutdown();
  }
});

test("runtime invalidation prevents a previously authenticated handshake from opening", () => {
  const f = fixture();
  try {
    const generation = f.hub.generation;
    f.hub.invalidate(f.deviceId);
    expect(f.hub.open(f.deviceId, 1, generation, f.socket)).toBeUndefined();
    expect(f.hub.connected(f.deviceId)).toBe(false);
  } finally {
    f.hub.shutdown();
  }
});

test("the request concurrency budget includes uploads and cancels every pending request on invalidation", async () => {
  const f = fixture();
  const uploads: Promise<Response>[] = [];
  try {
    for (let i = 0; i < tunnelLimits.concurrentRequests; i++) {
      const body = new ReadableStream<Uint8Array>({ start() {} });
      uploads.push(
        f.hub.proxy(
          f.deviceId,
          1,
          new Request("http://relay.test/v1/mcpList", { method: "POST", body }),
          "/v1/mcpList",
          {},
        ),
      );
    }
    expect((await f.request()).status).toBe(503);
    f.hub.invalidate(f.deviceId);
    expect((await Promise.all(uploads)).every((response) => response.status === 503)).toBe(true);
    expect(f.tunnel.reading).toBe(0);
  } finally {
    f.hub.shutdown();
  }
});

test("a slow SSE consumer has a fixed byte budget and cancels upstream on overflow", async () => {
  const f = fixture();
  try {
    const response = f.request();
    await Promise.resolve();
    const frame = f.sent.find((frame) => frame.type === "request")!;
    f.hub.message(
      f.tunnel,
      JSON.stringify({
        type: "response-head",
        id: frame.id,
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
    const stream = await response;
    const body = Buffer.alloc(tunnelLimits.chunkBytes).toString("base64");
    for (let i = 0; i <= tunnelLimits.bufferedBytes / tunnelLimits.chunkBytes; i++)
      f.hub.message(f.tunnel, JSON.stringify({ type: "response-chunk", id: frame.id, body }));
    await rejects(stream.text());
    expect(f.sent.some((sent) => sent.type === "cancel" && sent.id === frame.id)).toBe(true);
    expect(f.tunnel.pending.size).toBe(0);
  } finally {
    f.hub.shutdown();
  }
});

test("client disconnect sends cancel immediately and a previously aborted upload never reads its body", async () => {
  const f = fixture();
  try {
    const abort = new AbortController();
    const waiting = f.hub.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/descriptor", { signal: abort.signal }),
      "/v1/descriptor",
      {},
    );
    await Promise.resolve();
    abort.abort();
    expect((await waiting).status).toBe(503);
    expect(f.sent.some((frame) => frame.type === "cancel")).toBe(true);
    let reads = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          reads++;
        },
      },
      { highWaterMark: 0 },
    );
    const response = await f.hub.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/mcpList", {
        method: "POST",
        body,
        signal: abort.signal,
      }),
      "/v1/mcpList",
      {},
    );
    expect(response.status).toBe(503);
    expect(reads).toBe(0);
  } finally {
    f.hub.shutdown();
  }
});

test("relay owns MIME types even when a compromised device declares HTML", async () => {
  const f = fixture();
  try {
    for (const path of ["/v1/descriptor", "/v1/events?cursor=abc"]) {
      const response = f.hub.proxy(
        f.deviceId,
        1,
        new Request(`http://relay.test${path}`),
        path,
        {},
      );
      await Promise.resolve();
      const request = f.sent.findLast((frame) => frame.type === "request")!;
      f.hub.message(
        f.tunnel,
        JSON.stringify({
          type: "response-head",
          id: request.id,
          status: 200,
          headers: { "content-type": "text/html" },
        }),
      );
      f.hub.message(f.tunnel, JSON.stringify({ type: "response-end", id: request.id }));
      const result = await response;
      expect(result.headers.get("content-type")).toBe(
        path.startsWith("/v1/events") ? "text/event-stream" : "application/json",
      );
      expect(result.headers.get("x-content-type-options")).toBe("nosniff");
    }
  } finally {
    f.hub.shutdown();
  }
});
