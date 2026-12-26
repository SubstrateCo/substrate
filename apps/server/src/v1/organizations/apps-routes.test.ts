import { AppDisabledError } from "@substrate/database";

import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { describe, expect, test } from "bun:test";

describe.each(["/api/v1"])("%s app settings", (prefix) => {
  test("anonymous app reads stop before the service", async () => {
    const deps = appFixture();
    const scope = scopeFixture();
    deps.scopes = createTestScopes({
      api: {
        getSession: async () => null,
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
      repositories: {
        forSession: async () => ({
          ...scope.repositories,
          organizations: {
            ...scope.repositories.organizations,
            apps: async () => {
              throw new Error("must not reach service");
            },
          },
        }),
      },
    });
    const response = await createClientApp(deps).request(
      `${prefix}/organizations/apps?organizationId=org`,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      success: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  test("app updates reject missing core apps before calling the service", async () => {
    const deps = appFixture();
    const scope = scopeFixture();
    deps.scopes = createTestScopes({
      repositories: {
        forSession: async () => ({
          ...scope.repositories,
          organizations: {
            ...scope.repositories.organizations,
            updateApps: async () => {
              throw new Error("must not reach service");
            },
          },
        }),
      },
    });
    const response = await createClientApp(deps).request(`${prefix}/organizations/apps`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ organizationId: "org", enabledApps: ["tasks"] }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      success: false,
      error: { code: "INVALID_INPUT" },
    });
  });

  test("disabled apps map to HTTP 403 without record metadata", async () => {
    const deps = appFixture();
    const scope = scopeFixture();
    deps.scopes = createTestScopes({
      repositories: {
        forSession: async () => ({
          ...scope.repositories,
          organizations: {
            ...scope.repositories.organizations,
            apps: async () => {
              throw new AppDisabledError();
            },
          },
        }),
      },
    });
    const response = await createClientApp(deps).request(
      `${prefix}/organizations/apps?organizationId=org`,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: {
        code: "APP_DISABLED",
        message: "This app is disabled for this organization.",
        userMessage: "This app is disabled for this organization.",
      },
    });
  });
});

test("host app settings can read a member workspace other than the active workspace", async () => {
  const deps = appFixture();
  const scope = scopeFixture();
  const reads: string[] = [];
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async ({ organizationId }) => ({
        ...scope.repositories,
        organizations: {
          ...scope.repositories.organizations,
          apps: async () => {
            reads.push(organizationId);
            return { organizationId, enabledApps: ["messages", "agents"] };
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  expect((await app.request("/api/v1/organizations/apps?organizationId=other")).status).toBe(403);
  expect(reads).toEqual([]);
  const response = await app.request("/api/v1/organizations/host/apps?organizationId=other");
  expect(response.status).toBe(200);
  expect(reads).toEqual(["other"]);
});
