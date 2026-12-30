import { ServiceError } from "../../../shared/service-result";
import { createMeetingIce } from "./turn";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { z } from "zod";

for (const [name, request] of [
  [
    "network",
    async () => {
      throw new TypeError("private network details");
    },
  ],
  [
    "timeout",
    async () => {
      throw new DOMException("Timed out", "TimeoutError");
    },
  ],
  ["invalid JSON", async () => new Response("not JSON")],
] as const) {
  test(`TURN ${name} failures return a safe conflict`, async () => {
    const ice = createMeetingIce({ keyId: "key", apiToken: "secret" }, request);
    await rejects(
      ice.issue("org-a"),
      (error: Error) =>
        error instanceof ServiceError &&
        error.code === "CONFLICT" &&
        error.message === "Meeting relay credentials are unavailable. Try again.",
    );
  });
}

test("TURN returns only short-lived ICE values and requests the modern array endpoint", async () => {
  let captured: { url: string; authorization: string | null; body: unknown } | undefined;
  const ice = createMeetingIce({ keyId: "key", apiToken: "key-secret" }, async (url, options) => {
    const body = z.string().parse(options?.body);
    captured = {
      url: String(url),
      authorization: new Headers(options?.headers).get("authorization"),
      body: JSON.parse(body),
    };
    return Response.json({
      iceServers: [
        {
          urls: ["turns:turn.cloudflare.com:443?transport=tcp"],
          username: "short-user",
          credential: "short-password",
          internalSecret: "never-return",
        },
      ],
    });
  });
  expect(await ice.issue("org-a")).toEqual({
    username: "short-user",
    iceServers: [
      {
        urls: ["turns:turn.cloudflare.com:443?transport=tcp"],
        username: "short-user",
        credential: "short-password",
      },
    ],
  });
  expect(captured).toEqual({
    url: "https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers",
    authorization: "Bearer key-secret",
    body: { ttl: 86_400, customIdentifier: "org:org-a" },
  });
});

test("without TURN configuration the browser gets STUN, not invented relay credentials", async () => {
  const ice = createMeetingIce();
  expect(await ice.issue("org-a")).toEqual({
    iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }],
  });
  expect(ice.canRevoke).toBe(false);
  await rejects(ice.revoke("previously-issued"), /revocation is not configured/);
});

test("the explicit local SFU test override needs no public ICE server", async () => {
  const ice = createMeetingIce(undefined, undefined, true);
  expect(await ice.issue("org-a")).toEqual({ iceServers: [] });
  expect(ice.canRevoke).toBe(false);
  await rejects(ice.revoke("previously-issued"), /revocation is not configured/);
});

test("the local SFU never uses the public TURN API even with configured test credentials", async () => {
  let requests = 0;
  const ice = createMeetingIce(
    { keyId: "test-turn-key", apiToken: "test-turn-token" },
    async () => {
      requests++;
      return new Response(null, { status: 401 });
    },
    true,
  );
  expect(await ice.issue("org-a")).toEqual({ iceServers: [] });
  expect(requests).toBe(0);
  expect(ice.canRevoke).toBe(false);
});

for (const status of [204, 404]) {
  test(`TURN revocation treats ${status} as complete`, async () => {
    let captured: { url: string; init?: RequestInit } | undefined;
    const ice = createMeetingIce({ keyId: "key", apiToken: "secret" }, async (url, init) => {
      captured = { url, init };
      return new Response(null, { status });
    });
    await ice.revoke("user/with space");
    expect(captured?.url).toBe(
      "https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/user%2Fwith%20space/revoke",
    );
    expect(captured?.init).toMatchObject({
      method: "POST",
      redirect: "error",
    });
    expect(new Headers(captured?.init?.headers).get("authorization")).toBe("Bearer secret");
    expect(captured?.init?.body).toBeUndefined();
  });
}

test("TURN releases an unread response when the credential is already gone", async () => {
  let cancelled = false;
  const ice = createMeetingIce({ keyId: "key", apiToken: "secret" }, async () => {
    const body = new ReadableStream({
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { status: 404 });
  });
  await ice.revoke("user");
  expect(cancelled).toBe(true);
});

test("TURN revoke failures remain retryable and never expose provider details", async () => {
  for (const status of [200, 401, 500]) {
    const ice = createMeetingIce(
      { keyId: "key", apiToken: "secret" },
      async () => new Response("private", { status }),
    );
    await rejects(
      ice.revoke("user"),
      (error: Error) =>
        error instanceof ServiceError &&
        error.code === "CONFLICT" &&
        error.message === "Meeting relay credentials are unavailable. Try again.",
    );
  }
  const ice = createMeetingIce({ keyId: "key", apiToken: "secret" }, async () => {
    throw new TypeError("private network details");
  });
  await rejects(ice.revoke("user"), ServiceError);
});
