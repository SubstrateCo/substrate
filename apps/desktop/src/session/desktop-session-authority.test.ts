import { DesktopSessionAuthority, HarnessAccessDenied } from "./desktop-session-authority.ts";
import { afterEach, expect, jest, test } from "bun:test";
import { Deferred, Effect, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import { rejects } from "node:assert/strict";

afterEach(() => jest.useRealTimers());

test("session and configuration deadlines abort stuck reads and allow fresh requests", async () => {
  const runtime = ManagedRuntime.make(TestClock.layer());
  const started = Deferred.makeUnsafe<void>();
  const signals: AbortSignal[] = [];
  let stalled = true;
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    clock: await runtime.runPromise(TestClock.testClockWith(Effect.succeed)),
    fetchAPI: async (url, init) => {
      if (stalled) {
        if (init.signal) signals.push(init.signal);
        if (signals.length === 4) Deferred.doneUnsafe(started, Effect.void);
        return new Promise<Response>(() => {});
      }
      if (url.includes("get-session"))
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      if (url.includes("get-active-member-role")) return Response.json({ role: "member" });
      if (url.includes("organization/list")) return Response.json([{ id: "org", name: "Acme" }]);
      if (url.includes("host/apps"))
        return Response.json({
          success: true,
          data: { organizationId: "org", enabledApps: ["agents"] },
        });
      return Response.json({
        success: true,
        data: { agents: [], runSettings: [], serverUrl: "https://api.example.com" },
      });
    },
  });
  try {
    const read = () =>
      [
        authority.verify(),
        authority.catalog(),
        authority.appSettings("org"),
        authority.organizationNames(),
      ] as const;
    const pending = read().map((request) => rejects(request, { _tag: "TimeoutError" }));
    await runtime.runPromise(Deferred.await(started));
    await runtime.runPromise(TestClock.adjust("10 seconds"));
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false, false, false]);
    await runtime.runPromise(TestClock.adjust("20 seconds"));
    await Promise.all(pending);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    stalled = false;
    const [auth, catalog, settings, names] = await Promise.all(read());
    expect(auth.userId).toBe("user");
    expect(catalog.agents).toEqual([]);
    expect(settings.enabledApps).toEqual(["agents"]);
    expect(names[0]?.name).toBe("Acme");
  } finally {
    authority.invalidate();
    await runtime.dispose();
  }
});

test("workspace names are shared until invalidation and do not survive an account change", async () => {
  let calls = 0;
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      expect(new URL(url).pathname).toBe("/api/auth/organization/list");
      calls++;
      return Response.json([{ id: "org", name: calls === 1 ? "Acme" : "Renamed" }]);
    },
  });
  const first = authority.organizationNames();
  expect(authority.organizationNames()).toBe(first);
  expect(await first).toEqual([{ id: "org", name: "Acme" }]);
  authority.invalidateCatalog();
  expect(await authority.organizationNames()).toEqual([{ id: "org", name: "Renamed" }]);
  authority.invalidate();
  await authority.organizationNames();
  expect(calls).toBe(3);
});

test("a denied workspace-name read invalidates authority and can be retried", async () => {
  let denied = true;
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async () =>
      denied ? new Response(null, { status: 403 }) : Response.json([{ id: "org", name: "Acme" }]),
  });
  await rejects(authority.organizationNames(), HarnessAccessDenied);
  expect(authority.generation).toBe(1);
  denied = false;
  expect(await authority.organizationNames()).toEqual([{ id: "org", name: "Acme" }]);
});

test("a session change releases pending reads even when the transport ignores abort", async () => {
  const blocked = Promise.withResolvers<Response>();
  const signals: AbortSignal[] = [];
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (_, init) => {
      signals.push(init.signal!);
      return blocked.promise;
    },
  });
  const results: string[] = [];
  const reads = [
    authority.verify(),
    authority.catalog(),
    authority.appSettings("org"),
    authority.organizationNames(),
  ].map((read) => read.catch((error: Error) => results.push(error.message)));
  authority.invalidate();
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(results).toEqual(Array(4).fill("Session changed."));
    expect(signals.filter((signal) => signal.aborted)).toHaveLength(4);
  } finally {
    blocked.resolve(new Response(null, { status: 403 }));
    await Promise.all(reads);
  }
});

test("a stale catalog denial preserves the newly verified session and catalog", async () => {
  const oldResponse = Promise.withResolvers<Response>();
  let catalogCalls = 0;
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      if (new URL(url).pathname === "/api/auth/get-session")
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      if (url.includes("get-active-member-role")) return Response.json({ role: "owner" });
      catalogCalls++;
      if (catalogCalls === 1) return oldResponse.promise;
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
  const old = authority.catalog();
  authority.invalidate();
  const auth = await authority.verify();
  const generation = authority.generation;
  const current = authority.catalog();
  await current;

  oldResponse.resolve(new Response(null, { status: 403 }));
  await rejects(old, /Session changed\./);
  expect(authority.generation).toBe(generation);
  expect(authority.identity).toBe(auth.identity);
  expect(changes).toBe(1);
  expect(authority.catalog()).toBe(current);
  expect(catalogCalls).toBe(2);
});

test("a current catalog denial invalidates the session", async () => {
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async () => new Response(null, { status: 403 }),
  });
  await rejects(authority.catalog(), HarnessAccessDenied);
  expect(authority.generation).toBe(1);
});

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
  enabledApps = ["messages", "agents", "future-app", "tasks"];
  authority.invalidate();
  expect((await authority.appSettings("org")).enabledApps).toEqual(["messages", "agents", "tasks"]);
});

test("confirm permits an active-workspace change but rejects another account", async () => {
  let userId = "user";
  let organizationId = "org";
  const authority = new DesktopSessionAuthority({
    backend: "https://api.example.com",
    fetchAPI: async (url) =>
      new URL(url).pathname === "/api/auth/get-session"
        ? Response.json({
            user: { id: userId, emailVerified: true },
            session: { activeOrganizationId: organizationId },
          })
        : Response.json({ role: "member" }),
  });
  const auth = await authority.verify();
  organizationId = "other-org";
  await authority.confirm(auth);
  userId = "another-user";
  await rejects(authority.confirm(auth), /Account changed\./);
});
