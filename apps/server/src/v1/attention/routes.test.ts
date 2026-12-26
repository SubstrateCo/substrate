import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

test("access decisions validate input, derive the reviewer from the session, and reject untrusted origins", async () => {
  const deps = appFixture();
  const decisions: unknown[] = [];
  const scope = scopeFixture();
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async ({ userId, organizationId }) => ({
        ...scope.repositories,
        accessRequests: {
          ...scope.repositories.accessRequests,
          decide: async (accessRequestId, decision) => {
            decisions.push({ userId, input: { organizationId, accessRequestId, decision } });
            return { result: { status: "approved" as const }, hints: [] };
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const input = {
    organizationId: "org",
    accessRequestId: crypto.randomUUID(),
    decision: "approve",
  };
  const send = (data: Record<string, string>, origin = "http://localhost:3000") =>
    app.request("/api/v1/attention/access-requests/decide", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(data),
    });
  expect((await send({ ...input, decision: "grant" })).status).toBe(400);
  expect((await send({ ...input, actorEntityId: crypto.randomUUID() })).status).toBe(400);
  expect((await send(input, "https://untrusted.example")).status).toBe(403);
  expect(decisions).toEqual([]);
  expect(await (await send(input)).json()).toEqual({ success: true, data: { status: "approved" } });
  expect(decisions).toEqual([{ userId: scopeFixture().userId, input }]);
});

test("attention uses the verified account without requiring an active workspace", async () => {
  const deps = appFixture();
  const scope = { ...scopeFixture(), organizationId: null };
  scope.session.session.activeOrganizationId = null;
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => scope.session,
      getActiveMemberRole: async () => {
        throw new Error("Account attention must not require an active membership.");
      },
    },
    repositories: {
      forVerifiedOwner: ({ userId }) => ({
        ...scope.owner,
        attention: async () => ({
          count: userId === scope.userId ? 6 : 100,
          organizations: [{ organizationId: "inactive-workspace", count: 6 }],
          timeZone: null,
        }),
      }),
    },
  });
  const response = await createClientApp(deps).request("/api/v1/attention?userId=another-person");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: {
      count: 6,
      organizations: [{ organizationId: "inactive-workspace", count: 6 }],
      timeZone: null,
    },
  });
});

test("focus lists the requested workspace and needs one", async () => {
  const deps = appFixture();
  const sessions: unknown[] = [];
  const focus = { updates: [], work: [], routines: [], invitations: [], accessRequests: [] };
  const scope = scopeFixture();
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async (identity) => {
        sessions.push(identity);
        return { ...scope.repositories, focus: { list: async () => focus } };
      },
    },
  });
  const app = createClientApp(deps);
  expect((await app.request("/api/v1/attention/focus")).status).toBe(400);
  expect(sessions).toEqual([]);
  const response = await app.request(
    `/api/v1/attention/focus?organizationId=${scope.organizationId}`,
  );
  expect(await response.json()).toEqual({ success: true, data: focus });
  expect(sessions).toEqual([
    expect.objectContaining({ userId: scope.userId, organizationId: scope.organizationId }),
  ]);
});

test("agent alerts use the verified account without requiring an active workspace", async () => {
  const deps = appFixture();
  const scope = { ...scopeFixture(), organizationId: null };
  scope.session.session.activeOrganizationId = null;
  const alert = {
    key: "request:one",
    organizationId: "inactive-workspace",
    kind: "question" as const,
    agentName: "Research",
    title: "Research has a question",
    body: "Which week?",
    createdAt: "2026-01-01T00:00:00.000Z",
    alert: true,
  };
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => scope.session,
      getActiveMemberRole: async () => {
        throw new Error("Agent alerts must not require an active membership.");
      },
    },
    repositories: {
      forVerifiedOwner: ({ userId }) => ({
        ...scope.owner,
        agentAlerts: async () => (userId === scope.userId ? [alert] : []),
      }),
    },
  });
  const response = await createClientApp(deps).request(
    "/api/v1/attention/agent-alerts?userId=another-person",
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, data: [alert] });
});

for (const path of ["/api/v1/attention", "/api/v1/attention/agent-alerts"])
  for (const verified of [false, true]) {
    test(`${path} rejects ${verified ? "anonymous" : "unverified"} sessions`, async () => {
      const deps = appFixture();
      const scope = scopeFixture();
      scope.session.user.emailVerified = false;
      const unreachable = async () => {
        throw new Error("Private attention must not be read.");
      };
      deps.scopes = createTestScopes({
        api: {
          getSession: async () => (verified ? null : scope.session),
          getActiveMemberRole: async () => ({ role: "owner" }),
        },
        repositories: {
          forVerifiedOwner: () => ({
            ...scope.owner,
            attention: unreachable,
            agentAlerts: unreachable,
          }),
        },
      });
      const response = await createClientApp(deps).request(path);
      expect(response.status).toBe(verified ? 401 : 403);
    });
  }
