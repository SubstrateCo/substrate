import { createPlatformClient } from "../platform/client.ts";
import { pairingFixture } from "../test-support.ts";
import { outboundTunnel } from "./outbound.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";

test("the tunnel refreshes expired credentials before its outbound handshake and answers heartbeat frames", async () => {
  const fixture = pairingFixture();
  const upgraded = Promise.withResolvers<Headers>();
  const pong = Promise.withResolvers<void>();
  const refreshed = {
    ...fixture.state.credentials,
    deviceAccessToken: `sda_${"z".repeat(43)}`,
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  let refreshes = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/credentials/refresh")) {
        refreshes++;
        return Response.json({ success: true, data: refreshed });
      }
      upgraded.resolve(request.headers);
      if (server.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      open(socket) {
        socket.send(JSON.stringify({ type: "ping" }));
      },
      message(_socket, message) {
        if (message === '{"type":"pong"}') pong.resolve();
      },
    },
  });
  fixture.state.platformOrigin = server.url.origin;
  fixture.state.credentials.accessExpiresAt = new Date(0).toISOString();
  const client = createPlatformClient({
    state: fixture.state,
    save: async () => {},
    onFenced() {},
  });
  const fiber = Effect.runFork(
    outboundTunnel(client, { origin: "http://device.invalid", fetch: () => Response.json({}) }),
  );
  try {
    const headers = await upgraded.promise;
    expect(headers.get("authorization")).toBe(`Bearer ${refreshed.deviceAccessToken}`);
    expect(headers.get("X-Substrate-Runtime-Epoch")).toBe("1");
    expect(refreshes).toBe(1);
    await pong.promise;
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
    await client.close();
    await server.stop(true);
  }
});
