import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import type { PairedState } from "../storage/state.ts";
import { pairingFixture } from "../test-support.ts";
import { createPlatformClient } from "./client.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";

test("refresh, me, catalogs, apps, capabilities and MCP requests carry the platform protocol even on the forbidden probe", async () => {
  const { state } = pairingFixture();
  state.credentials.accessExpiresAt = new Date(0).toISOString();
  const paths: string[] = [];
  const client = createPlatformClient({
    state,
    save: async () => {},
    onFenced: () => {},
    fetch: async (url, init) => {
      expect(new Headers(init?.headers).get(apiProtocolHeader)).toBe(String(apiProtocol));
      const path = new URL(url).pathname;
      paths.push(path);
      if (path.endsWith("/refresh"))
        return Response.json({
          success: true,
          data: {
            ...state.credentials,
            accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        });
      if (path.endsWith("/forbidden")) return new Response(null, { status: 403 });
      return Response.json({ success: true, data: {} });
    },
  });
  for (const path of [
    "/devices/me",
    "/agents/host/catalog",
    "/organizations/host/apps",
    "/devices/me/capabilities",
    "/mcp/call",
    "/mcp-gateway/call",
    "/forbidden",
  ])
    await client.fetchAPI(`${state.platformOrigin}/api/v1${path}`);
  expect(paths).toEqual([
    "/api/v1/devices/credentials/refresh",
    "/api/v1/devices/me",
    "/api/v1/agents/host/catalog",
    "/api/v1/organizations/host/apps",
    "/api/v1/devices/me/capabilities",
    "/api/v1/mcp/call",
    "/api/v1/mcp-gateway/call",
    "/api/v1/forbidden",
    "/api/v1/devices/me",
  ]);
});

test("concurrent expired-token requests rotate once and use epoch plus device bearer on retry", async () => {
  const { state } = pairingFixture();
  state.credentials.accessExpiresAt = new Date(0).toISOString();
  let rotations = 0;
  const requests: Headers[] = [];
  const saved: PairedState[] = [];
  const client = createPlatformClient({
    state,
    save: async (value) => {
      saved.push(value);
    },
    onFenced: () => {
      throw new Error("Unexpected fence");
    },
    fetch: async (input, init) => {
      if (input.endsWith("/credentials/refresh")) {
        rotations++;
        await Promise.resolve();
        return Response.json({
          success: true,
          data: {
            ...state.credentials,
            deviceAccessToken: "rotated",
            accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        });
      }
      requests.push(new Headers(init?.headers));
      return Response.json({ success: true, data: {} });
    },
  });
  await Promise.all([
    client.fetchAPI(state.platformOrigin + "/api/v1/test"),
    client.fetchAPI(state.platformOrigin + "/api/v1/test"),
  ]);
  expect(rotations).toBe(1);
  expect(saved).toHaveLength(1);
  expect(requests.map((h) => h.get("authorization"))).toEqual(["Bearer rotated", "Bearer rotated"]);
  expect(requests.every((h) => h.get("X-Substrate-Runtime-Epoch") === "1")).toBe(true);
  await rejects(client.fetchAPI("https://attacker.example/api"), /origin mismatch/);
});
test("host requests during scheduled rotation wait for the replacement bearer", async () => {
  const { state } = pairingFixture();
  const saving = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const client = createPlatformClient({
    state,
    onFenced: () => {},
    save: async () => {
      saving.resolve();
      await saved.promise;
    },
    fetch: async (url, init) => {
      if (url.endsWith("/credentials/refresh"))
        return Response.json({
          success: true,
          data: { ...state.credentials, deviceAccessToken: "replacement" },
        });
      return new Response(null, {
        status:
          new Headers(init?.headers).get("authorization") === "Bearer replacement" ? 200 : 404,
      });
    },
  });
  const rotation = Effect.runPromise(client.refresh);
  await saving.promise;
  const catalog = client.fetchAPI(`${state.platformOrigin}/api/v1/agents/host/catalog`);
  saved.resolve();
  await rotation;
  expect((await catalog).status).toBe(200);
});

test("credential revocation fences the device and tears down sessions exactly once", async () => {
  const { state } = pairingFixture();
  state.credentials.accessExpiresAt = new Date(0).toISOString();
  let fences = 0;
  const client = createPlatformClient({
    state,
    save: async () => {},
    onFenced: () => {
      fences++;
    },
    fetch: async () => new Response(null, { status: 403 }),
  });
  await rejects(client.fetchAPI(state.platformOrigin + "/api/v1/test"));
  await rejects(client.fetchAPI(state.platformOrigin + "/api/v1/test"));
  expect(client.active()).toBe(false);
  expect(fences).toBe(1);
});

test("shutdown drains a rotating credential write before releasing storage and sends no late request", async () => {
  const { state } = pairingFixture();
  state.credentials.accessExpiresAt = new Date(0).toISOString();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  let writes = 0;
  let requests = 0;
  let stopped = false;
  const client = createPlatformClient({
    state,
    save: async () => {
      writes++;
    },
    onFenced: () => {},
    fetch: async () => {
      requests++;
      started.resolve();
      return response.promise;
    },
  });
  const pending = client.fetchAPI(state.platformOrigin + "/api/v1/test");
  await started.promise;
  const closing = client.close().then(() => {
    stopped = true;
  });
  expect(stopped).toBe(false);
  response.resolve(
    Response.json({
      success: true,
      data: { ...state.credentials, accessExpiresAt: new Date(Date.now() + 600_000).toISOString() },
    }),
  );
  await rejects(pending, /stopped/);
  await closing;
  expect(writes).toBe(1);
  expect(requests).toBe(1);
  expect(stopped).toBe(true);
});
