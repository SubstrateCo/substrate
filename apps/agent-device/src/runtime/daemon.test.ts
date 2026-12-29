import { savePairing } from "../storage/state.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { openFileVault } from "../vault/cipher.ts";
import { serveDevice } from "./daemon.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

test("daemon starts both granted host loops without UI clients, authenticates realtime and removes discovery on shutdown", async () => {
  const directory = await temporaryDirectory();
  const fixture = pairingFixture();
  const reported = Promise.withResolvers<void>();
  const realtime = Promise.withResolvers<Headers>();
  const organizations = new Set<string>();
  const platform = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/realtime") {
        realtime.resolve(request.headers);
        if (server.upgrade(request)) return;
        return new Response(null, { status: 400 });
      }
      const reply = (data: z.core.util.JSONType) => Response.json({ success: true, data });
      if (url.pathname.endsWith("/credentials/refresh")) return reply(fixture.state.credentials);
      if (url.pathname.endsWith("/host/catalog"))
        return reply({ agents: [], organizations: [], runSettings: [] });
      if (url.pathname.endsWith("/host/apps"))
        return reply({ organizationId: url.searchParams.get("organizationId"), enabledApps: [] });
      if (url.pathname.endsWith("/host/reconcile")) {
        const body = z.object({ organizationId: z.string() }).parse(await request.json());
        organizations.add(body.organizationId);
        return reply({ turns: [], inputs: [], nextAvailableAt: null });
      }
      if (url.pathname.endsWith("/requests/answers")) return reply([]);
      if (url.pathname.endsWith("/me/capabilities")) reported.resolve();
      return reply({});
    },
    websocket: {
      open(socket) {
        socket.send(JSON.stringify({ version: 1, type: "ready" }));
      },
      message() {},
    },
  });
  fixture.state.platformOrigin = platform.url.origin;
  const cipher = await openFileVault(directory.path);
  await savePairing(directory.path, cipher, fixture.state);
  const fiber = Effect.runFork(
    Effect.scoped(serveDevice({ host: "127.0.0.1", port: 0, dataDir: directory.path })),
  );
  try {
    await Promise.race([reported.promise, Effect.runPromise(Fiber.join(fiber))]);
    expect([...organizations].sort()).toEqual(["org-a", "org-b"]);
    const headers = await realtime.promise;
    expect(headers.get("authorization")).toBe(
      `Bearer ${fixture.state.credentials.deviceAccessToken}`,
    );
    expect(headers.get("X-Substrate-Runtime-Epoch")).toBe("1");
    const manifest = JSON.parse(await readFile(join(directory.path, "runtime.json"), "utf8"));
    const descriptor = await fetch(`${manifest.url}/v1/descriptor`);
    expect(await descriptor.json()).toMatchObject({
      deviceId: fixture.state.credentials.deviceId,
      ready: true,
      capabilities: { interfacePreview: false },
    });
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber));
    await platform.stop(true);
    expect(
      await stat(join(directory.path, "runtime.json")).then(
        () => true,
        () => false,
      ),
    ).toBe(false);
    expect(
      await stat(join(directory.path, "daemon.lock")).then(
        () => true,
        () => false,
      ),
    ).toBe(false);
    await directory.close();
  }
});
