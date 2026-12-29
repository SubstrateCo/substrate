import { savePairing } from "../storage/state.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { openFileVault } from "../vault/cipher.ts";
import { serveDevice } from "./daemon.ts";
import { expect, test } from "bun:test";
import { Effect, Exit, Fiber } from "effect";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

for (const nativePreview of [false, true])
  test(`daemon starts both granted host loops without UI clients, authenticates realtime and removes discovery on shutdown (preview: ${nativePreview})`, async () => {
    const directory = await temporaryDirectory();
    const fixture = pairingFixture();
    const reported = Promise.withResolvers<void>();
    const realtime = Promise.withResolvers<Headers>();
    const organizations = new Set<string>();
    const previewReports: boolean[] = [];
    let rotations = 0;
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
        if (url.pathname.endsWith("/credentials/refresh")) {
          rotations++;
          return reply(fixture.state.credentials);
        }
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
        if (url.pathname.endsWith("/me/capabilities")) {
          const body = z
            .object({ capabilities: z.object({ interfacePreview: z.boolean() }) })
            .parse(await request.json());
          previewReports.push(body.capabilities.interfacePreview);
          reported.resolve();
        }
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
    const bootstrapToken = "desktop-bootstrap-token".repeat(3);
    const bootstrapFile = join(directory.path, "bootstrap-token");
    await writeFile(bootstrapFile, bootstrapToken, { mode: 0o600 });
    const fiber = Effect.runFork(
      Effect.scoped(
        serveDevice({
          host: "127.0.0.1",
          port: 0,
          dataDir: directory.path,
          localBootstrapFile: bootstrapFile,
          usagePrices: {
            read: async () => {
              throw new Error("This test must never fetch public model prices.");
            },
          },
          capturePreview: nativePreview
            ? async () => ({
                jpeg: "aW1hZ2U=",
                width: 1120,
                height: 760,
                contentHeight: 20,
                issues: [],
              })
            : undefined,
        }),
      ),
    );
    try {
      await Promise.race([reported.promise, Effect.runPromise(Fiber.join(fiber))]);
      expect([...organizations].sort()).toEqual(["org-a", "org-b"]);
      expect(rotations).toBe(0);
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
        capabilities: { interfacePreview: nativePreview },
      });
      expect(manifest.bootstrapToken).toBe(bootstrapToken);
      const detach = (token: string) =>
        fetch(`${manifest.url}/v1/local/detach`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        });
      expect((await detach("wrong-token".repeat(4))).status).toBe(401);
      expect(await (await fetch(`${manifest.url}/v1/descriptor`)).json()).toMatchObject({
        capabilities: { interfacePreview: nativePreview },
      });
      expect((await detach(bootstrapToken)).status).toBe(200);
      expect(await (await fetch(`${manifest.url}/v1/descriptor`)).json()).toMatchObject({
        ready: true,
        capabilities: { interfacePreview: false },
      });
      const detached = JSON.parse(await readFile(join(directory.path, "runtime.json"), "utf8"));
      expect(detached.capabilities.interfacePreview).toBe(false);
      expect(previewReports.at(-1)).toBe(false);
      const stop = (token: string) =>
        fetch(`${manifest.url}/v1/local/shutdown`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        });
      expect((await stop("wrong-token".repeat(4))).status).toBe(401);
      expect((await stop(bootstrapToken)).status).toBe(200);
      expect(Exit.isSuccess(await Effect.runPromise(Fiber.await(fiber)))).toBe(true);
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

test("daemon fails with DEVICE_REVOKED when the platform rejects credential refresh", async () => {
  const directory = await temporaryDirectory();
  const { state } = pairingFixture();
  const platform = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      return new Response(null, {
        status: new URL(request.url).pathname === "/api/v1/devices/credentials/refresh" ? 403 : 500,
      });
    },
  });
  try {
    state.platformOrigin = platform.url.origin;
    state.credentials.accessExpiresAt = new Date(0).toISOString();
    await savePairing(directory.path, await openFileVault(directory.path), state);
    const error = await Effect.runPromise(
      serveDevice({
        host: "127.0.0.1",
        port: 0,
        dataDir: directory.path,
        tunnel: false,
        usagePrices: {
          read: async () => {
            throw new Error("This test must never fetch public model prices.");
          },
        },
      }).pipe(Effect.scoped, Effect.flip),
    );
    expect(error).toMatchObject({ _tag: "DeviceError", code: "DEVICE_REVOKED" });
  } finally {
    await platform.stop(true);
    await directory.close();
  }
});
