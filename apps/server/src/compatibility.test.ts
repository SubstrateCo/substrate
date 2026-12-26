import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
  compatibilityPath,
  compatibilityPolicy,
} from "@substrate/contracts/compatibility";
import { success } from "@substrate/contracts/result";

import { createApp } from "./app";
import { appFixture, createTestScopes, scopeFixture } from "./test-support";
import { describe, expect, test } from "bun:test";

test("compatibility bootstrap is public, plain, uncached, and readable by a trusted client", async () => {
  const response = await createApp(appFixture()).request(compatibilityPath, {
    headers: { Origin: "http://localhost:3000" },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(compatibilityPolicy);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3000");
});

describe.each(["/api/v1"])("%s compatibility admission", (prefix) => {
  test.each([
    undefined,
    "",
    "0",
    String(apiProtocol + 1),
    `0${apiProtocol}`,
    `${apiProtocol}.0`,
    `${apiProtocol}e0`,
    `+${apiProtocol}`,
    "invalid",
    `${apiProtocol}, ${apiProtocol}`,
  ])("rejects protocol %s before session lookup or mutation", async (protocol) => {
    let sessions = 0;
    let mutations = 0;
    const deps = appFixture();
    const scope = scopeFixture();
    deps.scopes = createTestScopes({
      api: {
        getSession: async () => {
          sessions++;
          return null;
        },
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
      repositories: {
        forSession: async () => ({
          ...scope.repositories,
          organizations: {
            ...scope.repositories.organizations,
            updateApps: async () => {
              mutations++;
              throw new Error("Incompatible requests must not reach mutations.");
            },
          },
        }),
      },
    });
    const headers = new Headers({
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
    });
    if (protocol !== undefined) headers.set(apiProtocolHeader, protocol);
    const response = await createApp(deps).request(`${prefix}/organizations/apps`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        organizationId: "org",
        enabledApps: ["messages", "contacts", "agents", "files"],
      }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(compatibilityFailure());
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3000");
    expect(sessions).toBe(0);
    expect(mutations).toBe(0);
  });

  test("rejects before parsing JSON or applying the request body limit", async () => {
    const app = createApp(appFixture());
    for (const body of ["{", "x".repeat(1024 * 1024 + 1)]) {
      const response = await app.request(`${prefix}/tasks/mutations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
        },
        body,
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual(compatibilityFailure());
    }
  });

  test("accepts the supported protocol without bypassing authentication", async () => {
    let sessions = 0;
    const deps = appFixture();
    deps.scopes = createTestScopes({
      api: {
        getSession: async () => {
          sessions++;
          return null;
        },
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
    });
    const response = await createApp(deps).request(`${prefix}/attention`, {
      headers: { [apiProtocolHeader]: String(apiProtocol) },
    });
    expect(response.status).toBe(401);
    expect(sessions).toBe(1);
  });

  test("allows a headerless CORS preflight for the protocol header", async () => {
    const response = await createApp(appFixture()).request(`${prefix}/organizations/apps`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "PATCH",
        "Access-Control-Request-Headers": apiProtocolHeader,
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toBe(
      apiProtocolHeader.toLowerCase(),
    );
  });

  test("exempts only exact GET browser media, export, and ticket navigations", async () => {
    const deps = appFixture();
    deps.scopes = createTestScopes({
      api: {
        getSession: async () => null,
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
    });
    const app = createApp(deps);
    for (const path of [
      "/files/pictures/avatar/user",
      "/files/pictures/organization-logo/org/bytes",
      "/files/pictures/project-icon/invalid",
      "/files/invalid/bytes",
      "/files/invalid/content",
      "/files/attachments/messages/preview",
      "/files/attachments/messages/content",
      "/files/attachments/messages/playback",
      "/files/attachments/records/invalid/content",
      "/files/attachments/records/invalid/playback",
      "/file-library/image",
      "/file-library/download",
      "/file-library/playback",
      "/tasks/export",
      "/contacts/export",
      "/integrations/google/link/start",
    ]) {
      const navigation = await app.request(`${prefix}${path}`);
      expect([400, 401]).toContain(navigation.status);
      const head = await app.request(`${prefix}${path}`, { method: "HEAD" });
      expect([400, 401]).toContain(head.status);
      const mutation = await app.request(`${prefix}${path}`, { method: "POST" });
      expect(mutation.status).toBe(409);
      const child = await app.request(`${prefix}${path}/extra`);
      expect(child.status).toBe(409);
    }
    for (const path of [
      "/file-library/preview",
      "/files/storage",
      "/files/attachments/tasks/source",
      "/files/attachments/records/invalid",
    ]) {
      expect((await app.request(`${prefix}${path}`)).status).toBe(409);
    }
  });
});

test("auth, Stripe webhooks, health, and unrelated paths do not require a product protocol", async () => {
  const deps = appFixture();
  deps.auth.handler = async () => Response.json({ auth: true });
  let webhookBody = "";
  deps.services.billing.webhook = async (body) => {
    webhookBody = body;
    return success({ synced: false });
  };
  const app = createApp(deps);
  expect((await app.request("/health")).status).toBe(200);
  expect(await (await app.request("/api/auth/get-session")).json()).toEqual({ auth: true });
  const webhook = await app.request("/api/webhooks/stripe", {
    method: "POST",
    headers: { "stripe-signature": "signed" },
    body: "stripe payload",
  });
  expect(webhook.status).toBe(200);
  expect(webhookBody).toBe("stripe payload");
  expect((await app.request("/api/v11/attention")).status).toBe(404);
  expect((await app.request("/api/mobile-other/attention")).status).toBe(404);
});
