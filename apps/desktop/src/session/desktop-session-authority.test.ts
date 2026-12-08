import { DesktopSessionAuthority } from "./desktop-session-authority.ts";
import { afterEach, expect, jest, test } from "bun:test";
import { rejects } from "node:assert/strict";

afterEach(() => jest.useRealTimers());

test("local authority rechecks after five minutes even without a realtime hint", async () => {
  jest.useFakeTimers();
  let checks = 0;
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      if (new URL(url).pathname === "/api/auth/get-session") {
        checks++;
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      }
      return Response.json({ role: "owner" });
    },
  });
  await authority.verify();
  // Five session reads in five minutes before; one now.
  for (let minute = 1; minute < 5; minute++) {
    jest.advanceTimersByTime(60_000);
    await authority.verify();
  }
  jest.advanceTimersByTime(59_999);
  await authority.verify();
  expect(checks).toBe(1);
  jest.advanceTimersByTime(1);
  await authority.verify();
  expect(checks).toBe(2);
  // A cleared cache reads again at once.
  authority.invalidate();
  await authority.verify();
  expect(checks).toBe(3);
});

test("invalidation rejects an old verification and drops the catalog cache", async () => {
  const gate = Promise.withResolvers<void>();
  let delayed = true;
  let catalogCalls = 0;
  const cookieCache: (string | null)[] = [];
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      if (new URL(url).pathname === "/api/auth/get-session") {
        cookieCache.push(new URL(url).searchParams.get("disableCookieCache"));
        if (delayed) await gate.promise;
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      }
      if (url.includes("get-active-member-role")) return Response.json({ role: "owner" });
      catalogCalls++;
      return Response.json({
        success: true,
        data: { agents: [], runSettings: [], serverUrl: "https://api.example.test" },
      });
    },
  });
  let changes = 0;
  authority.onChange(() => {
    changes++;
  });
  const old = authority.verify();
  authority.invalidate();
  delayed = false;
  gate.resolve();
  await rejects(old, /Session changed\./);
  expect((await authority.verify()).organizationId).toBe("org");
  expect(cookieCache[0]).toBeNull();
  expect(cookieCache.length).toBeGreaterThan(1);
  expect(cookieCache.slice(1).every((value) => value === "true")).toBe(true);
  await authority.catalog();
  await authority.catalog();
  expect(catalogCalls).toBe(1);
  authority.invalidate();
  await authority.catalog();
  expect(catalogCalls).toBe(2);
  expect(changes).toBe(2);
});

test("app settings come from the server and refresh after a workspace hint", async () => {
  let enabledApps = ["messages", "agents", "tasks"];
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      if (new URL(url).pathname === "/api/auth/get-session")
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      if (url.includes("get-active-member-role")) return Response.json({ role: "member" });
      expect(new URL(url).searchParams.get("organizationId")).toBe("org");
      return Response.json({ success: true, data: { organizationId: "org", enabledApps } });
    },
  });
  expect((await authority.appSettings("org")).enabledApps).toContain("tasks");
  enabledApps = ["messages", "agents"];
  authority.invalidate();
  expect((await authority.appSettings("org")).enabledApps).not.toContain("tasks");
  // A newer server can add apps; this build keeps the ones it knows.
  enabledApps = ["messages", "agents", "future-app", "tasks"];
  authority.invalidate();
  expect((await authority.appSettings("org")).enabledApps).toEqual(["messages", "agents", "tasks"]);
});
