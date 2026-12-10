import type { JsonValue } from "@substrate/contracts/json";
import { defaultPresencePreferences } from "@substrate/contracts/presence";
import { AccessDeniedError } from "@substrate/database";

import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

const patch = (body: JsonValue, origin = "http://localhost:3000") => ({
  method: "PATCH",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify(body),
});

test("presence API resolves workspace from query or body and never accepts caller identity fields", async () => {
  const deps = appFixture();
  const calls: unknown[] = [];
  deps.services.presence.get = async (scope) => {
    calls.push({ organizationId: scope.organizationId, userId: scope.userId });
    return { success: true, data: { preferences: defaultPresencePreferences } };
  };
  deps.services.presence.update = async (scope, input) => {
    calls.push({ organizationId: scope.organizationId, input });
    return { success: true, data: { preferences: { ...defaultPresencePreferences, ...input } } };
  };
  const app = createClientApp(deps);
  const read = await app.request("/api/v1/presence/preferences?organizationId=org");
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual({
    success: true,
    data: { preferences: defaultPresencePreferences },
  });
  expect(calls[0]).toMatchObject({ organizationId: "org" });
  const saved = await app.request(
    "/api/v1/presence/preferences",
    patch({
      organizationId: "org",
      sharing: false,
    }),
  );
  expect(saved.status).toBe(200);
  expect(calls[1]).toEqual({
    organizationId: "org",
    input: { organizationId: "org", sharing: false },
  });
  for (const body of [
    { userId: "victim" },
    { actorId: crypto.randomUUID() },
    { mode: "active" },
    { expiresAt: "later" },
    { partnerSharing: "false" },
    { lastSeen: 123 },
  ])
    expect((await app.request("/api/v1/presence/preferences", patch(body))).status).toBe(400);
  expect(calls).toHaveLength(2);
  expect((await app.request("/api/v1/presence/preferences?organizationId=other-org")).status).toBe(
    403,
  );
  expect(calls).toHaveLength(2);
});

test("the call API takes one actor in the caller's workspace and nothing else", async () => {
  const deps = appFixture();
  const calls: unknown[] = [];
  deps.services.presence.call = async (scope, input) => {
    calls.push({ organizationId: scope.organizationId, input });
    return { success: true, data: { inCall: false } };
  };
  const app = createClientApp(deps);
  const actorId = crypto.randomUUID();
  const read = await app.request(`/api/v1/presence/call?organizationId=org&actorId=${actorId}`);
  expect(await read.json()).toEqual({ success: true, data: { inCall: false } });
  expect(calls).toEqual([{ organizationId: "org", input: { organizationId: "org", actorId } }]);
  for (const query of [
    "organizationId=org",
    "organizationId=org&actorId=bob",
    `organizationId=org&actorId=${actorId}&userId=victim`,
  ])
    expect((await app.request(`/api/v1/presence/call?${query}`)).status).toBe(400);
  expect(
    (await app.request(`/api/v1/presence/call?organizationId=other-org&actorId=${actorId}`)).status,
  ).toBe(403);
  expect(calls).toHaveLength(1);
});

test("presence preferences require verified membership and a trusted mutation origin", async () => {
  const deps = appFixture();
  let calls = 0;
  deps.services.presence.update = async () => {
    calls++;
    return { success: true, data: { preferences: defaultPresencePreferences } };
  };
  expect(
    (
      await createClientApp(deps).request(
        "/api/v1/presence/preferences",
        patch({ sharing: false }, "https://attacker.example"),
      )
    ).status,
  ).toBe(403);
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => null,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
  });
  expect((await createClientApp(deps).request("/api/v1/presence/preferences")).status).toBe(401);
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async () => {
        throw new AccessDeniedError();
      },
    },
  });
  expect((await createClientApp(deps).request("/api/v1/presence/preferences")).status).toBe(404);
  const unverified = scopeFixture().session;
  unverified.user.emailVerified = false;
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => unverified,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
  });
  expect((await createClientApp(deps).request("/api/v1/presence/preferences")).status).toBe(403);
  expect(calls).toBe(0);
});
