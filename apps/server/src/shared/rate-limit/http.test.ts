import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { createRealtimeHub } from "../../v1/realtime/hub";
import { createRealtimeRoutes } from "../../v1/realtime/routes";
import { canonicalIpHeader } from "./identity";
import { ratePolicies } from "./policies";
import type { RateLimiter } from "./types";
import { expect, mock, test } from "bun:test";
import { Hono } from "hono";

test("ingress denial runs zero session, service or realtime work and sends a readable cooldown", async () => {
  const deps = appFixture();
  const readSession = mock(async () => scopeFixture().session);
  const attention = mock(async () => {
    throw new Error("Denied ingress cannot read attention.");
  });
  deps.scopes = createTestScopes({
    api: {
      getSession: readSession,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: {
      forVerifiedOwner: () => ({ ...scopeFixture().owner, attention }),
    },
  });
  const reserve = mock(async () => null);
  deps.realtime = createRealtimeRoutes(
    createRealtimeHub({
      authenticate: reserve,
      recipients: async () => {
        throw new Error("Denied ingress cannot resolve recipients.");
      },
      reportFailure: () => {},
    }),
    deps.trustedOrigins,
  );
  deps.rateLimiter = { consume: async () => ({ allowed: false, retryAfterSeconds: 12 }) };
  const app = createClientApp(deps);
  for (const path of [
    "/api/v1/attention",
    "/api/v1/realtime",
    "/mcp",
    "/mcp/a/unknown",
    "/agent-signals/unknown",
  ]) {
    const response = await app.request(path, { headers: { origin: "http://localhost:3000" } });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("12");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(readSession).not.toHaveBeenCalled();
  expect(attention).not.toHaveBeenCalled();
  expect(reserve).not.toHaveBeenCalled();
  const response = await app.request("/api/v1/attention", {
    headers: { origin: "http://localhost:3000" },
  });
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3000");
  expect(response.headers.get("Access-Control-Expose-Headers")).toContain("Retry-After");
});

test("workspace changes cannot multiply a user's budget; tool and control traffic stay separate", async () => {
  const calls: { name: string; subject: readonly string[] }[] = [];
  const limiter: RateLimiter = {
    consume: async (policy, subject) => {
      calls.push({ name: policy.name, subject });
      return { allowed: policy.name !== ratePolicies.toolCalls.name, retryAfterSeconds: 5 };
    },
  };
  const session = scopeFixture().session;
  const scopes = createTestScopes({
    rateLimiter: limiter,
    api: {
      getSession: async () => session,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
  });
  const app = new Hono()
    .post("/api/v1/tasks/mutations", scopes.workspace(), (c) => c.body(null, 204))
    .post("/api/v1/mcp/call", scopes.user(), (c) => c.body(null, 204))
    .post("/api/v1/agent-work/device/heartbeat", scopes.user(), (c) => c.body(null, 204));
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await app.request("/api/v1/tasks/mutations", { method: "POST" })).status).toBe(204);
    session.session.activeOrganizationId = "other-org";
  }
  expect(calls.slice(0, 2)).toEqual([
    { name: "user-writes", subject: ["user-1"] },
    { name: "user-writes", subject: ["user-1"] },
  ]);
  expect((await app.request("/api/v1/mcp/call", { method: "POST" })).status).toBe(429);
  expect(
    (await app.request("/api/v1/agent-work/device/heartbeat", { method: "POST" })).status,
  ).toBe(204);
  expect(calls.at(-1)?.name).toBe("user-control");
});

test("an authenticated large-body scope is charged once and denial precedes workspace repository work", async () => {
  const consume = mock(async () => ({ allowed: true, retryAfterSeconds: 0 }));
  const scopes = createTestScopes({ rateLimiter: { consume } });
  // Use user scope rather than a validated membership input for the single-charge contract.
  const once = new Hono().post("/api/v1/mcp/call", scopes.authenticated(), scopes.user(), (c) =>
    c.body(null, 204),
  );
  expect((await once.request("/api/v1/mcp/call", { method: "POST" })).status).toBe(204);
  expect(consume).toHaveBeenCalledTimes(1);
  const repos = mock(async () => scopeFixture().repositories);
  const denied = createTestScopes({
    rateLimiter: { consume: async () => ({ allowed: false, retryAfterSeconds: 1 }) },
    repositories: { forSession: repos },
  });
  const app = new Hono().post("/denied", denied.workspace(), (c) => c.body(null, 204));
  expect((await app.request("/denied", { method: "POST" })).status).toBe(429);
  expect(repos).not.toHaveBeenCalled();
});

test("auth receives Railway's canonical identity and never a caller's internal assertion", async () => {
  const deps = appFixture();
  deps.clientIpSource = "railway";
  const identities: (string | null)[] = [];
  deps.auth = {
    handler: async (request) => {
      identities.push(request.headers.get(canonicalIpHeader));
      return new Response(null, { status: 429, headers: { "X-Retry-After": "20" } });
    },
  };
  const response = await createClientApp(deps).request("/api/auth/ok", {
    headers: {
      "x-real-ip": "203.0.113.1",
      [canonicalIpHeader]: "198.51.100.1",
    },
  });
  expect(identities).toEqual(["203.0.113.1"]);
  expect(response.headers.get("Retry-After")).toBe("20");
});

test("pre-auth ingress denial keeps the native authentication error protocol", async () => {
  const deps = appFixture();
  const handler = mock(async () => new Response(null, { status: 200 }));
  deps.auth = { handler };
  deps.rateLimiter = { consume: async () => ({ allowed: false, retryAfterSeconds: 10 }) };
  const response = await createClientApp(deps).request("/api/auth/sign-in/email", {
    method: "POST",
  });
  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("10");
  expect(await response.json()).toEqual({
    code: "RATE_LIMITED",
    message: "Too many requests. Try again shortly.",
  });
  expect(handler).not.toHaveBeenCalled();
});

test("health and signed webhooks remain available when admission storage is down", async () => {
  const deps = appFixture();
  const consume = mock(async () => {
    throw new Error("Store down");
  });
  deps.rateLimiter = { consume };
  const webhook = mock(async () => ({ success: true as const, data: { synced: false } }));
  deps.services.billing.webhook = webhook;
  const app = createClientApp(deps);
  expect((await app.request("/health")).status).toBe(200);
  expect(
    (
      await app.request("/api/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "test-signature" },
        body: "{}",
      })
    ).status,
  ).toBe(200);
  expect(webhook).toHaveBeenCalledTimes(1);
  expect(consume).not.toHaveBeenCalled();
});
