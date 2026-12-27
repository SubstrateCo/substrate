import type { PairedState } from "../storage/state.ts";
import { pairingFixture } from "../test-support.ts";
import { createPlatformClient } from "./client.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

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
