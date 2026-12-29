import {
  deviceTunnelFrame,
  tunnelLimits,
  type DeviceTunnelFrame,
} from "@substrate/contracts/device-api";

import { DeviceRelayHub } from "./hub";
import {
  createValkeyRelayCluster,
  decodeRelayOwner,
  encodeRelayOwner,
  relayClusterMessage,
} from "./valkey";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function valkeyUrl() {
  const url = process.env.TEST_VALKEY_URL;
  if (!url) throw new Error("TEST_VALKEY_URL is required for the Valkey device relay tests.");
  return url;
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() >= deadline) throw new Error("Timed out waiting for condition.");
    await Bun.sleep(10);
  }
}

async function clusterFixture() {
  const url = valkeyUrl();
  const prefix = `substrate:device-relay:test:${crypto.randomUUID()}`;
  const hubA = new DeviceRelayHub({
    cluster: createValkeyRelayCluster({ url, prefix, instanceId: `a-${crypto.randomUUID()}` }),
  });
  const hubB = new DeviceRelayHub({
    cluster: createValkeyRelayCluster({ url, prefix, instanceId: `b-${crypto.randomUUID()}` }),
  });
  await Promise.all([hubA.start(), hubB.start()]);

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
  const tunnel = hubA.open(deviceId, 1, hubA.generation, socket)!;
  await tunnel.claimed;

  return {
    url,
    prefix,
    hubA,
    hubB,
    deviceId,
    sent,
    closed,
    socket,
    tunnel,
    async close() {
      await Promise.all([hubA.stop(), hubB.stop()]);
    },
  };
}

test("relay owner encoding and cluster message validation reject malformed or unsafe frames", () => {
  const encoded = encodeRelayOwner({
    instanceId: "inst-1",
    runtimeEpoch: 3,
    tunnelId: "tun-1",
  });
  expect(decodeRelayOwner(encoded)).toEqual({
    instanceId: "inst-1",
    runtimeEpoch: 3,
    tunnelId: "tun-1",
  });
  expect(decodeRelayOwner("bad")).toBeNull();
  expect(decodeRelayOwner("inst-1|0|tun-1")).toBeNull();
  expect(decodeRelayOwner("inst-1|nan|tun-1")).toBeNull();

  const request = {
    type: "proxy-request",
    replyTo: "inst-b",
    deviceId: crypto.randomUUID(),
    runtimeEpoch: 1,
    frame: {
      type: "request",
      id: crypto.randomUUID(),
      method: "POST",
      path: "/v1/auth/redeem",
      headers: { cookie: "platform-session" },
    },
  };
  expect(relayClusterMessage.safeParse(request).success).toBe(false);
  expect(
    relayClusterMessage.safeParse({
      ...request,
      frame: { ...request.frame, path: "/v1/local/shutdown", headers: {} },
    }).success,
  ).toBe(false);
});

test("cross-replica Valkey relay reports connectivity and proxies HTTP requests with owned MIME types", async () => {
  const f = await clusterFixture();
  try {
    expect(await f.hubB.isConnected(f.deviceId, 1)).toBe(true);
    expect(await f.hubB.isConnected(f.deviceId, 2)).toBe(false);
    const connected = await f.hubB.connectedDevices([
      { deviceId: f.deviceId, runtimeEpoch: 1 },
      { deviceId: crypto.randomUUID(), runtimeEpoch: 1 },
    ]);
    expect(connected.has(f.deviceId)).toBe(true);
    expect(connected.size).toBe(1);

    const pendingResponse = f.hubB.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/mcpList", {
        method: "POST",
        body: JSON.stringify({ organizationId: "org-a" }),
      }),
      "/v1/mcpList",
      { "content-type": "application/json" },
    );
    await waitFor(() => f.sent.some((frame) => frame.type === "request"));
    const requestFrame = f.sent.find((frame) => frame.type === "request")!;
    expect(requestFrame.method).toBe("POST");
    expect(requestFrame.path).toBe("/v1/mcpList");
    expect(Buffer.from(requestFrame.body!, "base64").toString("utf8")).toBe(
      JSON.stringify({ organizationId: "org-a" }),
    );

    const payload = JSON.stringify({ servers: ["linear"] });
    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-head",
        id: requestFrame.id,
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-chunk",
        id: requestFrame.id,
        body: Buffer.from(payload).toString("base64"),
      }),
    );
    f.hubA.message(f.tunnel, JSON.stringify({ type: "response-end", id: requestFrame.id }));

    const response = await pendingResponse;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ servers: ["linear"] });
    expect(f.tunnel.pending.size).toBe(0);
  } finally {
    await f.close();
  }
});

test("cross-replica SSE streams live chunks and propagates client cancel to the owning replica", async () => {
  const f = await clusterFixture();
  try {
    const abort = new AbortController();
    const pendingResponse = f.hubB.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/events", { signal: abort.signal }),
      "/v1/events",
      { accept: "text/event-stream" },
    );
    await waitFor(() => f.sent.some((frame) => frame.type === "request"));
    const requestFrame = f.sent.find((frame) => frame.type === "request")!;

    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-head",
        id: requestFrame.id,
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-chunk",
        id: requestFrame.id,
        body: Buffer.from(": connected\n\n").toString("base64"),
      }),
    );

    const response = await pendingResponse;
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(": connected");

    const nextRead = reader.read();
    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-chunk",
        id: requestFrame.id,
        body: Buffer.from('data: {"id":"evt-1"}\n\n').toString("base64"),
      }),
    );
    expect(new TextDecoder().decode((await nextRead).value)).toContain('"id":"evt-1"');

    await reader.cancel();
    await waitFor(() =>
      f.sent.some((frame) => frame.type === "cancel" && frame.id === requestFrame.id),
    );
    expect(f.tunnel.pending.size).toBe(0);
  } finally {
    await f.close();
  }
});

test("cross-replica invalidation closes the owning replica socket and errors active SSE immediately", async () => {
  const f = await clusterFixture();
  try {
    const pendingResponse = f.hubB.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/events"),
      "/v1/events",
      { accept: "text/event-stream" },
    );
    await waitFor(() => f.sent.some((frame) => frame.type === "request"));
    const requestFrame = f.sent.find((frame) => frame.type === "request")!;
    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-head",
        id: requestFrame.id,
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
    f.hubA.message(
      f.tunnel,
      JSON.stringify({
        type: "response-chunk",
        id: requestFrame.id,
        body: Buffer.from(": connected\n\n").toString("base64"),
      }),
    );
    const response = await pendingResponse;
    const reader = response.body!.getReader();
    await reader.read();

    const reading = reader.read();
    const ended = rejects(reading);
    f.hubB.invalidate(f.deviceId);
    await ended;
    await waitFor(() => !f.hubA.connected(f.deviceId));
    expect(f.closed).toContain(4001);
    expect(await f.hubB.isConnected(f.deviceId, 1)).toBe(false);

    const offline = await f.hubB.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/descriptor"),
      "/v1/descriptor",
      {},
    );
    expect(offline.status).toBe(503);
    expect(await offline.json()).toEqual({ error: "DEVICE_OFFLINE" });
  } finally {
    await f.close();
  }
});

test("superseding a tunnel on another replica closes the old replica socket without clearing the new owner", async () => {
  const f = await clusterFixture();
  try {
    const sentB: DeviceTunnelFrame[] = [];
    const socketB = {
      send(data: string) {
        sentB.push(deviceTunnelFrame.parse(JSON.parse(data)));
      },
      close() {},
    };
    const tunnelB = f.hubB.open(f.deviceId, 2, f.hubB.generation, socketB)!;
    await tunnelB.claimed;

    await waitFor(() => !f.hubA.connected(f.deviceId));
    expect(f.hubB.connected(f.deviceId)).toBe(true);
    expect(await f.hubA.isConnected(f.deviceId, 2)).toBe(true);
    expect(await f.hubA.isConnected(f.deviceId, 1)).toBe(false);

    const responsePromise = f.hubA.proxy(
      f.deviceId,
      2,
      new Request("http://relay.test/v1/descriptor"),
      "/v1/descriptor",
      {},
    );
    await waitFor(() => sentB.some((frame) => frame.type === "request"));
    const requestFrame = sentB.find((frame) => frame.type === "request")!;
    f.hubB.message(
      tunnelB,
      JSON.stringify({
        type: "response-head",
        id: requestFrame.id,
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    f.hubB.message(
      tunnelB,
      JSON.stringify({
        type: "response-chunk",
        id: requestFrame.id,
        body: Buffer.from(JSON.stringify({ ok: true })).toString("base64"),
      }),
    );
    f.hubB.message(tunnelB, JSON.stringify({ type: "response-end", id: requestFrame.id }));

    const response = await responsePromise;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  } finally {
    await f.close();
  }
});

test("cross-replica proxy enforces owning replica concurrency limits and fences mismatched runtimeEpoch", async () => {
  const f = await clusterFixture();
  try {
    const mismatched = await f.hubB.proxy(
      f.deviceId,
      99,
      new Request("http://relay.test/v1/descriptor"),
      "/v1/descriptor",
      {},
    );
    expect(mismatched.status).toBe(503);
    expect(f.sent).toHaveLength(0);

    const localInFlight: Promise<Response>[] = [];
    for (let i = 0; i < tunnelLimits.concurrentRequests; i++) {
      localInFlight.push(
        f.hubA.proxy(
          f.deviceId,
          1,
          new Request("http://relay.test/v1/descriptor"),
          "/v1/descriptor",
          {},
        ),
      );
    }
    await waitFor(() => f.tunnel.pending.size === tunnelLimits.concurrentRequests);

    const rejected = await f.hubB.proxy(
      f.deviceId,
      1,
      new Request("http://relay.test/v1/descriptor"),
      "/v1/descriptor",
      {},
    );
    expect(rejected.status).toBe(503);
    expect(await rejected.json()).toEqual({ error: "LIMIT_EXCEEDED" });

    f.hubA.invalidate(f.deviceId);
    await Promise.all(localInFlight);
  } finally {
    await f.close();
  }
});
