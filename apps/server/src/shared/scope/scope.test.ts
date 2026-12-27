import { desktopInstallationHeader } from "@substrate/contracts/desktop/links";
import { success } from "@substrate/contracts/result";
import { AccessDeniedError, BillingRequiredError } from "@substrate/database";

import { sessionFixture } from "../../auth/test-support";
import { createTestScopes, scopeFixture } from "../../test-support";
import { respond, v } from "../http";
import { securityRequests } from "../security/request";
import { deviceAuthHeaders, devicePrincipal } from "./device-test-support";
import type { ScopeDependencies, ScopeEnv } from "./scope";
import type { SettingsScope, UserScope } from "./types";
import { expect, mock, test } from "bun:test";
import { Hono } from "hono";
import { z } from "zod";

for (const [session, code] of [
  [null, "UNAUTHENTICATED"],
  [sessionFixture({ emailVerified: false }), "FORBIDDEN"],
  [sessionFixture({ organizationId: "other" }), "WORKSPACE_CHANGED"],
  [sessionFixture({ organizationId: null }), "WORKSPACE_CHANGED"],
] as const) {
  test(`workspace rejects ${code} before workspace repositories or service access`, async () => {
    const forSession = mock(async () => scopeFixture().repositories);
    const forVerifiedOwner = mock(() => scopeFixture().owner);
    const service = mock(() => success(null));
    const scopes = createTestScopes({
      api: {
        getSession: async () => session,
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
      repositories: { forSession, forVerifiedOwner },
    });
    const app = new Hono<ScopeEnv>().get(
      "/",
      v("query", z.object({ organizationId: z.string() })),
      scopes.workspace("query"),
      (c) => respond(c, service()),
    );
    const response = await app.request("/?organizationId=org");
    expect(await response.json()).toMatchObject({ success: false, error: { code } });
    expect(forSession).not.toHaveBeenCalled();
    expect(service).not.toHaveBeenCalled();
  });
}

test("removed membership fails before the workspace service", async () => {
  const scopes = createTestScopes({
    repositories: {
      forVerifiedOwner: () => scopeFixture().owner,
      forSession: async () => {
        throw new AccessDeniedError();
      },
    },
  });
  const service = mock(() => success(null));
  const app = new Hono<ScopeEnv>().get("/", scopes.workspace(), (c) => respond(c, service()));
  const response = await app.request("/");
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  expect(service).not.toHaveBeenCalled();
});

test("a locked workspace answers 402 before the workspace service; only billing resolves it", async () => {
  const scopes = createTestScopes({
    repositories: {
      forVerifiedOwner: () => scopeFixture().owner,
      forSession: async (_identity, access) => {
        if (!access?.allowLocked) throw new BillingRequiredError();
        return scopeFixture().repositories;
      },
    },
  });
  const service = mock(() => success(null));
  const app = new Hono<ScopeEnv>()
    .get("/workspace", scopes.workspace(), (c) => respond(c, service()))
    .get("/billing", scopes.billing(), (c) => respond(c, service()));
  const locked = await app.request("/workspace");
  expect(locked.status).toBe(402);
  expect(await locked.json()).toMatchObject({ error: { code: "BILLING_REQUIRED" } });
  expect(service).not.toHaveBeenCalled();
  expect((await app.request("/billing")).status).toBe(200);
  expect(service).toHaveBeenCalledTimes(1);
});

test("workspace requests do not construct unused owner repositories", async () => {
  const forVerifiedOwner = mock(() => scopeFixture().owner);
  const scopes = createTestScopes({
    repositories: {
      forVerifiedOwner,
      forSession: async () => scopeFixture().repositories,
    },
  });
  const app = new Hono<ScopeEnv>().get("/", scopes.workspace(), (c) =>
    c.json({ userId: c.var.scope.userId }),
  );
  expect(await (await app.request("/")).json()).toEqual({ userId: "user-1" });
  expect(forVerifiedOwner).not.toHaveBeenCalled();
});

test("owner scope works without an active workspace and parses only the installation header", async () => {
  const session = sessionFixture({ organizationId: null });
  const installationId = crypto.randomUUID();
  const forVerifiedOwner = mock(() => scopeFixture().owner);
  const scopes = createTestScopes({
    api: { getSession: async () => session, getActiveMemberRole: async () => ({ role: "owner" }) },
    repositories: {
      forVerifiedOwner,
      forSession: async () => {
        throw new Error("No workspace");
      },
    },
  });
  const app = new Hono<ScopeEnv<UserScope>>().get("/", scopes.user(), (c) =>
    c.json({ userId: c.var.scope.userId }),
  );
  const response = await app.request("/", {
    headers: { [desktopInstallationHeader]: installationId },
  });
  expect(await response.json()).toEqual({ userId: session.user.id });
  expect(forVerifiedOwner).toHaveBeenCalledWith({
    userId: session.user.id,
    installationId,
    organizationId: null,
  });
});

test("device scope rejects browser cookies even with the matching installation header", async () => {
  const installationId = crypto.randomUUID();
  const forDeviceSession = mock(async () => {
    throw new AccessDeniedError();
  });
  const scopes = createTestScopes({ repositories: { forDeviceSession } });
  const service = mock(() => success(null));
  const app = new Hono().post(
    "/",
    v("json", z.object({ organizationId: z.string(), installationId: z.uuid() })),
    scopes.device("json"),
    (c) => respond(c, service()),
  );
  for (const header of [undefined, crypto.randomUUID(), installationId]) {
    const headers = new Headers({ "content-type": "application/json" });
    if (header) headers.set(desktopInstallationHeader, header);
    const response = await app.request("/", {
      method: "POST",
      headers,
      body: JSON.stringify({ organizationId: "org", installationId }),
    });
    expect(response.status).toBe(401);
  }
  expect(forDeviceSession).not.toHaveBeenCalled();
  expect(service).not.toHaveBeenCalled();
});

test("member scope serves a named organization that is not the active one", async () => {
  const lines: string[] = [];
  const forSession = mock(async () => scopeFixture().repositories);
  const scopes = createTestScopes({
    api: {
      getSession: async () => sessionFixture({ organizationId: "active" }),
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: { forSession, forVerifiedOwner: () => scopeFixture().owner },
  });
  const app = new Hono<ScopeEnv>()
    .use(securityRequests("direct", (line) => lines.push(line)))
    .get(
      "/",
      v("query", z.object({ organizationId: z.string().optional() })),
      scopes.member("query"),
      (c) => c.json({ organizationId: c.var.scope.organizationId }),
    );
  expect(await (await app.request("/?organizationId=other")).json()).toEqual({
    organizationId: "other",
  });
  expect(JSON.parse(lines[0]!)).toMatchObject({
    event: "http.request",
    userId: "user-1",
    organizationId: "other",
  });
  // Agent calls are refused while the workspace is locked for billing.
  expect(forSession).toHaveBeenCalledWith(
    { userId: "user-1", organizationId: "other" },
    { allowLocked: false },
  );
  // Without a named organization nothing resolves, not even the active one.
  expect(await (await app.request("/")).json()).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(forSession).toHaveBeenCalledTimes(1);
});

test("member scope refuses an organization the user is not a member of", async () => {
  const scopes = createTestScopes({
    repositories: {
      forVerifiedOwner: () => scopeFixture().owner,
      forSession: async () => {
        throw new AccessDeniedError();
      },
    },
  });
  const service = mock(() => success(null));
  const app = new Hono<ScopeEnv>().get(
    "/",
    v("query", z.object({ organizationId: z.string() })),
    scopes.member("query"),
    (c) => respond(c, service()),
  );
  const response = await app.request("/?organizationId=other");
  expect(await response.json()).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  expect(service).not.toHaveBeenCalled();
});

test("device scope serves the agent host in an organization that is not the active one", async () => {
  const installationId = crypto.randomUUID();
  const forDeviceSession = mock(
    async () =>
      // SAFETY: This boundary-only test never calls the native repository methods.
      ({ agentWork: {} }) as Awaited<
        ReturnType<ScopeDependencies["repositories"]["forDeviceSession"]>
      >,
  );
  const scopes = createTestScopes({
    api: {
      getSession: async () => sessionFixture({ organizationId: "active" }),
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: {
      forDeviceSession,
      authenticateDevice: async () => devicePrincipal(installationId),
    },
  });
  const app = new Hono().post(
    "/",
    v("json", z.object({ organizationId: z.string(), installationId: z.uuid() })),
    scopes.device("json"),
    (c) => c.json({ organizationId: c.var.scope.organizationId }),
  );
  const response = await app.request("/", {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceAuthHeaders },
    body: JSON.stringify({ organizationId: "other", installationId }),
  });
  expect(await response.json()).toEqual({ organizationId: "other" });
  expect(forDeviceSession).toHaveBeenCalledWith({
    userId: "user-1",
    organizationId: "other",
    installationId,
    deviceId: devicePrincipal(installationId).id,
    runtimeEpoch: 1,
  });
});

test("settings membership is checked only for verified sessions with an active workspace", async () => {
  for (const session of [
    null,
    sessionFixture({ emailVerified: false }),
    sessionFixture({ organizationId: null }),
    sessionFixture(),
  ]) {
    const getActiveMemberRole = mock(async () => ({ role: "owner" }));
    const api: ScopeDependencies["api"] = { getSession: async () => session, getActiveMemberRole };
    const scopes = createTestScopes({ api });
    const app = new Hono<ScopeEnv<SettingsScope>>().get("/", scopes.settings(), (c) =>
      c.json({ role: c.var.scope.role }),
    );
    const response = await app.request("/");
    const expected = !!session?.user.emailVerified && !!session.session.activeOrganizationId;
    expect(await response.json()).toEqual({ role: expected ? "owner" : null });
    expect(getActiveMemberRole).toHaveBeenCalledTimes(expected ? 1 : 0);
  }
});

test("device middleware constructs only the registered-device repository", async () => {
  const installationId = crypto.randomUUID();
  const forSession = mock(async () => scopeFixture().repositories);
  const forVerifiedOwner = mock(() => scopeFixture().owner);
  const forDeviceSession = mock(
    async () =>
      // SAFETY: This boundary-only test never calls the native repository methods.
      ({ agentWork: {} }) as Awaited<
        ReturnType<ScopeDependencies["repositories"]["forDeviceSession"]>
      >,
  );
  const scopes = createTestScopes({
    repositories: {
      forSession,
      forVerifiedOwner,
      forDeviceSession,
      authenticateDevice: async () => devicePrincipal(installationId),
    },
  });
  const app = new Hono().post(
    "/",
    v("json", z.object({ organizationId: z.string(), installationId: z.uuid() })),
    scopes.device("json"),
    (c) => c.json({ userId: c.var.scope.userId }),
  );
  const response = await app.request("/", {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceAuthHeaders },
    body: JSON.stringify({ organizationId: "org", installationId }),
  });
  expect(await response.json()).toEqual({ userId: "user-1" });
  expect(forDeviceSession).toHaveBeenCalledTimes(1);
  expect(forSession).not.toHaveBeenCalled();
  expect(forVerifiedOwner).not.toHaveBeenCalled();
});

test("device and installation scopes reject a missing runtime epoch before repository access", async () => {
  const installationId = crypto.randomUUID();
  const forDeviceSession = mock(async () => {
    throw new Error("Must not reach device repositories");
  });
  const scopes = createTestScopes({
    repositories: {
      authenticateDevice: async () => devicePrincipal(installationId),
      forDeviceSession,
    },
  });
  const validate = v("json", z.object({ organizationId: z.string(), installationId: z.uuid() }));
  for (const app of [
    new Hono().post("/", validate, scopes.device("json"), (c) => c.json({})),
    new Hono().post("/", validate, scopes.machineMember("json"), (c) => c.json({})),
    new Hono().post("/", validate, scopes.installation("json"), (c) => c.json({})),
  ]) {
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: deviceAuthHeaders.authorization,
      },
      body: JSON.stringify({ organizationId: "org-a", installationId }),
    });
    expect(response.status).toBe(403);
  }
  expect(forDeviceSession).not.toHaveBeenCalled();
});
