import { deviceSessionHeader } from "@substrate/contracts/device-api";

import { DeviceConnectionManager } from "../../../../../../packages/device-client/src/connection";
import { deviceFixture } from "../../../../../../packages/device-client/src/test-support";
import { createDeviceTransport } from "../../../../../../packages/device-client/src/transport";
import { createPlatformClient } from "../../../../../agent-device/src/platform/client";
import { outboundTunnel } from "../../../../../agent-device/src/tunnel/outbound";
import type { DeviceService } from "../service";
import { relayResponse } from "./http";
import { DeviceRelayHub } from "./hub";
import { createDeviceTunnelRoutes } from "./tunnel-routes";
import { websocket } from "@hono/bun";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { Hono } from "hono";
import { rejects } from "node:assert/strict";

async function relayFixture() {
  const device = deviceFixture();
  const hub = new DeviceRelayHub();
  const opened = Promise.withResolvers<void>();
  const received: Headers[] = [];
  const signals: AbortSignal[] = [];
  const service: Pick<DeviceService, "relayHub" | "relay" | "tunnel"> = {
    relayHub: hub,
    relay: async (userId, id) =>
      userId === device.target.userId && id === device.target.deviceId
        ? { success: true, data: { runtimeEpoch: 1 } }
        : { success: false, error: { code: "FORBIDDEN", message: "Access denied." } },
    tunnel: async (headers) =>
      headers.get("authorization") === `Bearer ${device.state.credentials.deviceAccessToken}` &&
      headers.get("X-Substrate-Runtime-Epoch") === "1"
        ? {
            success: true,
            data: {
              deviceId: device.target.deviceId,
              runtimeEpoch: 1,
              generation: hub.generation,
              expiresAt: Date.now() + 600_000,
            },
          }
        : { success: false, error: { code: "FORBIDDEN", message: "Access denied." } },
  };
  // SAFETY: these transport routes call only the three explicitly implemented service members.
  const transportService = service as DeviceService;
  const app = new Hono().route("/api/v1", createDeviceTunnelRoutes(transportService));
  app.on(["GET", "POST"], `/api/v1/devices/${device.target.deviceId}/relay/*`, (c) => {
    if (c.req.raw.headers.get("cookie") !== "platform-session=private") return c.body(null, 401);
    return relayResponse(c, transportService, device.target.userId, device.target.deviceId);
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
    websocket: {
      ...websocket,
      open(socket) {
        websocket.open(socket);
        opened.resolve();
      },
    },
  });
  device.state.platformOrigin = server.url.origin;
  const client = createPlatformClient({ state: device.state, save: async () => {}, onFenced() {} });
  const fiber = Effect.runFork(
    outboundTunnel(client, {
      origin: device.transport.origin,
      fetch(request) {
        received.push(request.headers);
        if (request.url.endsWith("/events")) signals.push(request.signal);
        return device.app.fetch(request);
      },
    }),
  );
  await opened.promise;
  const relay = `${server.url.origin}/api/v1/devices/${device.target.deviceId}/relay`;
  const transport = createDeviceTransport({
    origin: relay,
    relay: true,
    fetch(request, init) {
      const headers = new Headers(request.headers);
      headers.set("cookie", "platform-session=private");
      headers.set("origin", server.url.origin);
      headers.set("x-platform-session", "never-forward");
      return fetch(request, { ...init, headers });
    },
  });
  const manager = new DeviceConnectionManager({
    transport: () => transport,
    connectGrant: async ({ clientPublicKeyThumbprint }) => ({
      grant: device.issue({ clientPublicKeyThumbprint }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  });
  const connection = manager.connection({
    ...device.target,
    platformOrigin: server.url.origin,
    endpoint: relay,
    routes: [{ kind: "relay", endpoint: relay }],
  });
  return {
    device,
    hub,
    server,
    client,
    received,
    signals,
    connection,
    async close() {
      manager.disconnectAll();
      hub.shutdown();
      await Effect.runPromise(Fiber.interrupt(fiber));
      await client.close();
      await server.stop(true);
      device.close();
    },
  };
}

test("DeviceClient crosses a real outbound WebSocket for HTTP and live SSE, stripping every platform credential", async () => {
  const fixture = await relayFixture();
  try {
    expect(await fixture.connection.client.homedAgents({ organizationId: "org-a" })).toEqual([]);
    const token = fixture.connection.activeSession!.token;
    const stream = await Effect.runPromise(
      fixture.connection.client.transport.request("/v1/events", {
        headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" },
      }),
    );
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(": connected");
    const read = reader.read();
    fixture.device.events.publish({ version: 1, id: "live", organizationId: "org-a", type: "mcp" });
    expect(new TextDecoder().decode((await read).value)).toContain('"id":"live"');
    for (const headers of fixture.received) {
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("origin")).toBeNull();
      expect(headers.get("x-platform-session")).toBeNull();
      expect(headers.get(deviceSessionHeader)).toBeNull();
    }
    await reader.cancel();
  } finally {
    await fixture.close();
  }
});

for (const change of ["revocation", "organization grant update"]) {
  test(`${change} fences the live tunnel and errors active SSE immediately`, async () => {
    const fixture = await relayFixture();
    try {
      await fixture.connection.client.homedAgents({ organizationId: "org-a" });
      const response = await Effect.runPromise(
        fixture.connection.client.transport.request("/v1/events", {
          headers: { authorization: `Bearer ${fixture.connection.activeSession!.token}` },
        }),
      );
      const reader = response.body!.getReader();
      await reader.read();
      const reading = reader.read();
      const ended = rejects(reading);
      fixture.hub.invalidate(fixture.device.target.deviceId);
      expect(fixture.hub.connected(fixture.device.target.deviceId)).toBe(false);
      await ended;
      const offline = await Effect.runPromise(
        fixture.connection.client.transport.request("/v1/descriptor"),
      );
      expect(offline.status).toBe(503);
      expect(await offline.json()).toEqual({ error: "DEVICE_OFFLINE" });
    } finally {
      await fixture.close();
    }
  });
}
