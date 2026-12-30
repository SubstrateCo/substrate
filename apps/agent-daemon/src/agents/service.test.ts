import { createAgentWorkRuntime } from "@substrate/agent-host";
import { agentId, organizationId, runtimeFixture } from "@substrate/agent-host/testing";
import { AgentWorkStore } from "@substrate/client-storage/agent-work";
import type { LocalToolRequest } from "@substrate/contracts/agent-tools/mcp";
import { defaultExecutionLimits, type AgentCatalog } from "@substrate/contracts/agents";
import type { RealtimeDomain, RealtimeUpdate } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import {
  DesktopSessionAuthority,
  sessionVerificationMs,
} from "../session/desktop-session-authority.ts";
import { memoryMetricsIntervalMs } from "./memory-metrics.ts";
import { createAgentWorkService } from "./service.ts";
import { parsePrices } from "./usage/pricing.ts";
import { afterEach, expect, jest, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";

const backend = "https://api.example.com";
const handoff = { objectives: "Ship it.", openWork: "", references: [] };
const unscopedLocalCall: LocalToolRequest = {
  tool: "save_handoff",
  sessionId: "session-1",
  organizationId: "org-1",
  agentId: "00000000-0000-4000-8000-0000000000a1",
  input: handoff,
  turn: { turnId: "00000000-0000-4000-8000-0000000000a2", attempt: 1 },
};

function gate() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    entered: entered.promise,
    release: () => released.resolve(),
    async wait() {
      entered.resolve();
      await released.promise;
    },
  };
}

async function expectUnavailable(service: ReturnType<typeof createAgentWorkService>) {
  // Bun's assertion returns a promise at runtime, despite its synchronous type.
  await Promise.resolve(expect(service.call("homedAgents")).rejects.toThrow("unavailable"));
}

function change(domain: RealtimeDomain): RealtimeUpdate {
  return {
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org-1",
    domain,
  };
}

async function flush() {
  for (let index = 0; index < 40; index++) await new Promise((resolve) => setImmediate(resolve));
}

function heldOpen(pending: ReturnType<typeof gate>) {
  let held = false;
  let closed = 0;
  return {
    closed: () => closed,
    openStore: async (path: string, migrationsDirectory?: string): Promise<AgentWorkStore> => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      if (held) return store;
      held = true;
      await pending.wait();
      return observeClose(store, () => closed++);
    },
  };
}

function observeClose(store: AgentWorkStore, onClose: () => void): AgentWorkStore {
  return Object.create(store, {
    close: {
      value: () => {
        onClose();
        store.close();
      },
    },
  });
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  jest.useRealTimers();
  await cleanup?.();
  cleanup = undefined;
});

async function serviceFixture(
  overrides: Partial<
    Pick<
      Parameters<typeof createAgentWorkService>[0],
      "openStore" | "createRuntime" | "blocked" | "log" | "resetConnections" | "usagePrices"
    >
  > = {},
) {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  const root = await mkdtemp(join(tmpdir(), "opencode", "agent-work-service-"));
  const requests: string[] = [];
  const waiters: { path: string; resolve: () => void }[] = [];
  const deniedOnce = new Set<string>();
  const catalogDenials: number[] = [];
  let sessionStatus = 200;
  let organizationId = "org-1";
  let userId = "user-1";
  let sessionGate: ReturnType<typeof gate> | undefined;
  let registrationGate: ReturnType<typeof gate> | undefined;
  let heartbeatGate: ReturnType<typeof gate> | undefined;
  let closeGate: ReturnType<typeof gate> | undefined;
  const closedOrganizations: string[] = [];
  const registeredOrganizations: string[] = [];
  const syncedOrganizations: string[] = [];
  const claims: z.core.util.JSONType[] = [];
  let catalog: AgentCatalog = {
    agents: [],
    organizations: [],
    runSettings: [],
    serverUrl: backend,
  };
  const ok = (data: z.core.util.JSONType) => Response.json({ success: true, data });
  const serviceOptions = {
    backend,
    installationId: "00000000-0000-4000-8000-0000000000d1",
    device: { name: "Laptop", platform: "win32" },
    accountsDirectory: root,
    notify: () => {},
    log: () => {},
    blocked: () => false,
    harness: {
      synchronize: async () => {},
      execute: async () => {
        throw new Error("No harness in this test.");
      },
      closeOrganization: async (id: string) => {
        closedOrganizations.push(id);
        await closeGate?.wait();
      },
    },
    async fetchAPI(url: string, init: RequestInit) {
      const path = new URL(url).pathname;
      requests.push(path);
      for (const waiter of waiters.filter((entry) => entry.path === path)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve();
      }
      if (deniedOnce.delete(path))
        return Response.json(
          { success: false, error: { code: "UNAUTHENTICATED", message: "Sign in." } },
          { status: 401 },
        );
      if (path === "/api/auth/get-session") {
        const currentOrganization = organizationId;
        const currentUser = userId;
        await sessionGate?.wait();
        if (sessionStatus !== 200) return new Response(null, { status: sessionStatus });
        return Response.json({
          user: { id: currentUser, emailVerified: true },
          session: { activeOrganizationId: currentOrganization },
        });
      }
      if (path === "/api/auth/organization/get-active-member-role")
        return Response.json({ role: "owner" });
      if (path === "/api/v1/agents/list") {
        const status = catalogDenials.shift();
        return status ? new Response(null, { status }) : ok(catalog);
      }
      if (path === "/api/v1/organizations/host/apps")
        return ok({
          organizationId: new URL(url).searchParams.get("organizationId"),
          enabledApps: ["messages", "agents"],
        });
      if (path.endsWith("/device/register")) {
        registeredOrganizations.push(organizationId);
        await registrationGate?.wait();
      }
      if (path.endsWith("/device/heartbeat")) await heartbeatGate?.wait();
      if (path.endsWith("/host/reconcile")) {
        syncedOrganizations.push((await new Response(init.body).json()).organizationId);
        return ok({ turns: claims.splice(0), inputs: [], nextAvailableAt: null });
      }
      if (path.endsWith("/requests/answers")) return ok([]);
      return ok(null);
    },
  };
  const authority = new DesktopSessionAuthority(serviceOptions);
  const service = createAgentWorkService({ ...serviceOptions, ...overrides, authority });
  cleanup = async () => {
    sessionGate?.release();
    registrationGate?.release();
    heartbeatGate?.release();
    closeGate?.release();
    await service.stop();
    await rm(root, { recursive: true, force: true });
  };
  return {
    service,
    deniedOnce,
    catalogDenials,
    claims,
    closedOrganizations,
    registeredOrganizations,
    syncedOrganizations,
    requested(path: string) {
      const request = Promise.withResolvers<void>();
      waiters.push({ path, resolve: request.resolve });
      return request.promise;
    },
    invalidated() {
      const invalidation = Promise.withResolvers<void>();
      const unsubscribe = authority.onChange(() => {
        unsubscribe();
        invalidation.resolve();
      });
      return invalidation.promise;
    },
    organization(id: string) {
      organizationId = id;
    },
    /** Homes one agent per organization on this desktop. */
    homeAgentsIn(...organizations: string[]) {
      catalog = {
        agents: organizations.map((organization) => ({
          kind: "harness" as const,
          id: `agent-${organization}`,
          organizationId: organization,
          name: organization,
          instructions: "",
          harness: "claude",
          enabled: true,
          disabledApps: [],
          substrateGuide: true,
          isDefault: false,
          maxConcurrentTurns: 3,
          executionLimits: defaultExecutionLimits,
          avatar: "100000",
        })),
        organizations: organizations.map((id) => ({ id, name: id })),
        runSettings: organizations.map((organization) => ({
          agentId: `agent-${organization}`,
          homeDevice: {
            id: "device-1",
            name: "Laptop",
            online: true,
            current: true,
            backgroundPaused: false,
            oneTaskAtATime: false,
          },
          proactiveEnabled: true,
        })),
        serverUrl: backend,
      };
    },
    account(id: string) {
      userId = id;
    },
    holdSession() {
      return (sessionGate = gate());
    },
    holdRegistration() {
      return (registrationGate = gate());
    },
    holdHeartbeat() {
      return (heartbeatGate = gate());
    },
    holdClose() {
      return (closeGate = gate());
    },
    sessionStatus(status: number) {
      sessionStatus = status;
    },
    sessionChecks: () => requests.filter((path) => path === "/api/auth/get-session").length,
    catalogReads: () => requests.filter((path) => path === "/api/v1/agents/list").length,
    heartbeats: () =>
      requests.filter((path) => path === "/api/v1/agent-work/device/heartbeat").length,
    memberChecks: () =>
      requests.filter((path) => path === "/api/auth/organization/get-active-member-role").length,
    requests: () => [...requests],
  };
}

test("local memory reads try other organizations and preserve the last runtime error", async () => {
  const failure = new Error("Memory storage unavailable.");
  let fail = false;
  const f = await serviceFixture({
    createRuntime: (...args) => ({
      ...createAgentWorkRuntime(...args),
      memoryList: async () => {
        if (args[0].organizationId === "org-1") throw new Error("Agent not found.");
        if (fail) throw failure;
        return [];
      },
    }),
  });
  f.homeAgentsIn("org-1", "org-2");
  f.service.start();
  expect(await f.service.call("memory.list", agentId)).toEqual([]);
  fail = true;
  await Promise.resolve(expect(f.service.call("memory.list", agentId)).rejects.toBe(failure));
  await f.service.stop();
  await Promise.resolve(
    expect(f.service.call("memory.list", agentId)).rejects.toThrow(
      "Agent work is unavailable. Sign in and try again.",
    ),
  );
});

test("memory metrics use account-local logs and discard retired account samples", async () => {
  jest.useFakeTimers();
  const contexts: Parameters<typeof createAgentWorkRuntime>[0][] = [];
  const paths: string[] = [];
  const f = await serviceFixture({
    createRuntime: (...args) => {
      contexts.push(args[0]);
      return createAgentWorkRuntime(...args);
    },
    openStore: async (path, migrationsDirectory) => {
      paths.push(join(path, "..", "..", "logs", "memory-metrics.log"));
      return AgentWorkStore.open(path, migrationsDirectory);
    },
  });
  const sample = { kind: "cooldown" as const };
  f.homeAgentsIn("org-1", "org-2");
  f.service.start();
  await f.service.call("homedAgents");
  expect(contexts[0]?.recordAgentMetric).toBeDefined();
  expect(contexts[1]?.recordAgentMetric).toBe(contexts[0]?.recordAgentMetric);
  for (let index = 0; index < 10; index++) contexts[index % 2]!.recordAgentMetric!(sample);
  expect(await Bun.file(paths[0]!).exists()).toBe(false);
  await advanceTimersAsync(memoryMetricsIntervalMs);
  const first = await readFile(paths[0]!, "utf8");
  expect(JSON.parse(first)).toMatchObject({
    event: "agent-cooldown-aggregate",
    samples: 10,
  });
  for (let index = 0; index < 10; index++) contexts[0]!.recordAgentMetric!(sample);
  f.account("user-2");
  f.service.onRealtime(change("session"));
  await f.service.call("homedAgents");
  const replacement = contexts.at(-1)!;
  expect(paths[1]).not.toBe(paths[0]);
  for (let index = 0; index < 10; index++) contexts[0]!.recordAgentMetric!(sample);
  for (let index = 0; index < 10; index++) replacement.recordAgentMetric!(sample);
  await advanceTimersAsync(memoryMetricsIntervalMs);
  expect(await readFile(paths[0]!, "utf8")).toBe(first);
  expect(JSON.parse(await readFile(paths[1]!, "utf8"))).toMatchObject({
    samples: 10,
  });
  await f.service.stop();
  const second = await readFile(paths[1]!, "utf8");
  for (let index = 0; index < 10; index++) replacement.recordAgentMetric!(sample);
  await advanceTimersAsync(memoryMetricsIntervalMs);
  expect(await readFile(paths[1]!, "utf8")).toBe(second);
});

test.each([401, 403, 404])(
  "catalog denial %i settles verification without an immediate retry",
  async (status) => {
    const f = await serviceFixture();
    f.catalogDenials.push(status, status);
    f.service.start();
    await expectUnavailable(f.service);
    expect(f.catalogReads()).toBe(1);
    f.catalogDenials.length = 0;
    await f.service.call("homedAgents");
    expect(f.catalogReads()).toBe(2);
  },
);

test("usage reads one bounded local window without new server requests", async () => {
  const windows: [string, number, number][] = [];
  const f = await serviceFixture({
    openStore: async (path, migrationsDirectory) => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      store.events.usage = async (organizationId, since, until) => {
        windows.push([organizationId, since, until]);
        return [{ createdAt: until - 1, userAgentId: agentId, harness: "claude" }];
      };
      return store;
    },
  });
  f.service.start();
  await f.service.call("homedAgents");
  const requests = f.requests();
  jest.useFakeTimers();
  const now = Date.now();
  jest.setSystemTime(now);
  for (const days of [1, 7, 30, 90] as const) {
    const report = await f.service.call("usage", { organizationId: "org-1", days });
    const since = new Date(now);
    if (days === 1) {
      since.setMinutes(0, 0, 0);
      since.setTime(since.getTime() - 23 * 60 * 60_000);
    } else {
      since.setHours(0, 0, 0, 0);
      since.setDate(since.getDate() - days + 1);
    }
    expect(windows.at(-1)).toEqual(["org-1", since.getTime(), now + 1]);
    expect(report).toMatchObject({
      buckets: expect.arrayContaining([since.getTime()]),
      rows: [expect.objectContaining({ userAgentId: agentId, turns: 1 })],
    });
  }
  expect(windows).toHaveLength(4);
  expect(f.requests()).toEqual(requests);
});

test("usage loads public prices only after authorization and uses them for estimates", async () => {
  const reads: (readonly string[])[] = [];
  const prices = parsePrices({
    openai: { models: { "gpt-6.1-sol": { cost: { input: 20, output: 100 } } } },
  });
  const f = await serviceFixture({
    usagePrices: async (ids) => {
      reads.push(ids);
      return prices;
    },
    openStore: async (path, migrationsDirectory) => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      store.events.usage = async (_organizationId, _since, until) => [
        {
          createdAt: until - 1,
          userAgentId: agentId,
          harness: "codex",
          usage: { model: "openai/gpt-6.1-sol", inputTokens: 1_000_000, outputTokens: 0 },
        },
      ];
      return store;
    },
  });
  await Promise.resolve(
    expect(f.service.call("usage", { organizationId: "org-1", days: 7 })).rejects.toThrow(
      "unavailable",
    ),
  );
  f.service.start();
  await f.service.call("homedAgents");
  await Promise.resolve(
    expect(f.service.call("usage", { organizationId: "org-2", days: 7 })).rejects.toThrow(
      "unavailable",
    ),
  );
  expect(reads).toEqual([]);
  expect(await f.service.call("usage", { organizationId: "org-1", days: 7 })).toMatchObject({
    rows: [expect.objectContaining({ costUsd: 20, pricedTurns: 1 })],
  });
  expect(reads).toEqual([["openai/gpt-6.1-sol"]]);
});

test("usage skips prices for empty or unmodeled attempts and selects nested model IDs", async () => {
  const reads: (readonly string[])[] = [];
  let rows: Awaited<ReturnType<AgentWorkStore["events"]["usage"]>> = [];
  const f = await serviceFixture({
    usagePrices: async (ids) => {
      reads.push(ids);
      return undefined;
    },
    openStore: async (path, migrationsDirectory) => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      store.events.usage = async () => rows;
      return store;
    },
  });
  f.service.start();
  expect(await f.service.call("usage", { organizationId: "org-1", days: 7 })).toMatchObject({
    rows: [],
  });
  rows = [{ createdAt: Date.now(), userAgentId: agentId, harness: "claude" }];
  await f.service.call("usage", { organizationId: "org-1", days: 7 });
  expect(reads).toEqual([]);
  rows = [
    {
      createdAt: Date.now(),
      userAgentId: agentId,
      harness: "claude",
      usage: {
        model: "ignored-top-level",
        modelUsage: [
          { model: "claude-sonnet-4.6-20260201" },
          { model: "openrouter/vendor/model" },
          { model: "claude-sonnet-4.6-20260201" },
        ],
      },
    },
  ];
  await f.service.call("usage", { organizationId: "org-1", days: 7 });
  expect(reads).toEqual([["claude-sonnet-4.6-20260201", "openrouter/vendor/model"]]);
});

test("usage cannot return a report if its session changes while reading prices", async () => {
  const pending = gate();
  const f = await serviceFixture({
    usagePrices: async () => {
      await pending.wait();
      return undefined;
    },
    openStore: async (path, migrationsDirectory) => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      store.events.usage = async (_organizationId, _since, until) => [
        {
          createdAt: until - 1,
          userAgentId: agentId,
          harness: "codex",
          usage: { model: "gpt-6.1-sol" },
        },
      ];
      return store;
    },
  });
  f.service.start();
  await f.service.call("homedAgents");
  const report = f.service.call("usage", { organizationId: "org-1", days: 7 });
  const rejected = report.then(
    () => "unexpected success",
    (error: Error) => error.message,
  );
  await pending.entered;
  f.account("user-2");
  f.service.onRealtime(change("session"));
  pending.release();
  expect(await rejected).toBe("Agent work is unavailable. Sign in and try again.");
});

for (const [timing, organizationId] of [
  ["cold start", "org-1"],
  ["a workspace switch", "org-2"],
] as const) {
  test(`usage opened during ${timing} waits for the verified account store`, async () => {
    const reads: string[] = [];
    const f = await serviceFixture({
      openStore: async (path, migrationsDirectory) => {
        const store = await AgentWorkStore.open(path, migrationsDirectory);
        store.events.usage = async (organizationId, _since, until) => {
          reads.push(organizationId);
          return [{ createdAt: until - 1, userAgentId: agentId, harness: "claude" }];
        };
        return store;
      },
    });
    if (organizationId === "org-2") {
      f.service.start();
      await f.service.call("homedAgents");
    }
    const pending = f.holdSession();
    if (organizationId === "org-2") {
      f.organization(organizationId);
      f.service.onRealtime(change("session"));
    } else f.service.start();
    const result = f.service.call("usage", { organizationId, days: 7 }).then(
      (report) => ({ report }),
      (error: Error) => ({ error }),
    );
    await pending.entered;
    pending.release();
    expect(await result).toMatchObject({
      report: { rows: [expect.objectContaining({ userAgentId: agentId, turns: 1 })] },
    });
    expect(reads).toEqual([organizationId]);
  });
}

test("usage rejects another organization even when its agents run here", async () => {
  let reads = 0;
  const f = await serviceFixture({
    openStore: async (path, migrationsDirectory) => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      store.events.usage = async () => {
        reads++;
        return [];
      };
      return store;
    },
  });
  f.homeAgentsIn("org-1", "org-2");
  f.service.start();
  await f.service.call("homedAgents");
  await Promise.resolve(
    expect(f.service.call("usage", { organizationId: "org-2", days: 7 })).rejects.toThrow(
      "unavailable",
    ),
  );
  expect(reads).toBe(0);
});

test("usage discards an in-flight report when the account changes", async () => {
  const pending = gate();
  const f = await serviceFixture({
    openStore: async (path, migrationsDirectory) => {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      store.events.usage = async () => {
        await pending.wait();
        return [];
      };
      return store;
    },
  });
  f.service.start();
  await f.service.call("homedAgents");
  const report = f.service.call("usage", { organizationId: "org-1", days: 7 });
  const rejected = report.then(
    () => "unexpected success",
    (error: Error) => error.message,
  );
  await pending.entered;
  f.account("user-2");
  f.service.onRealtime(change("session"));
  pending.release();
  expect(await rejected).toBe("Agent work is unavailable. Sign in and try again.");
});

test("calls cannot open agent work before start or after stop", async () => {
  const f = await serviceFixture();
  await expectUnavailable(f.service);
  expect(f.sessionChecks()).toBe(0);
  f.service.start();
  await f.service.call("homedAgents");
  await f.service.stop();
  await expectUnavailable(f.service);
});

test("a blocked desktop cannot register or open agent work until the gate allows it", async () => {
  let blocked = true;
  const f = await serviceFixture({ blocked: () => blocked });
  f.service.start();
  await expectUnavailable(f.service);
  expect(f.sessionChecks()).toBe(0);
  expect(f.registeredOrganizations).toEqual([]);
  blocked = false;
  f.service.start();
  await f.service.call("homedAgents");
  expect(f.registeredOrganizations).toHaveLength(1);
});

test("tool results cannot silently succeed without an organization runtime", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await Promise.resolve(
    expect(
      f.service.observeToolCall(
        { ...unscopedLocalCall, organizationId: "missing-org", tool: "list_projects", input: {} },
        { success: true, data: [] },
      ),
    ).rejects.toThrow("Tool result could not be recorded"),
  );
});

test("a failed tool-result write is reported and cannot claim to be recorded", async () => {
  const logs: string[] = [];
  const f = await serviceFixture({
    log: (message) => logs.push(message),
    createRuntime: (...args) => ({
      ...createAgentWorkRuntime(...args),
      observeToolCall: async () => {
        throw new Error("Transcript storage unavailable.");
      },
    }),
  });
  f.service.start();
  await f.service.call("homedAgents");
  await Promise.resolve(
    expect(
      f.service.observeToolCall(
        { ...unscopedLocalCall, tool: "list_projects", input: {} },
        { success: true, data: [] },
      ),
    ).rejects.toThrow("Transcript storage unavailable."),
  );
  expect(logs).toContain("Tool result could not be recorded.");
});

test("missing harness runtimes are reported during operation but not after shutdown", async () => {
  const logs: string[] = [];
  const f = await serviceFixture({ log: (message) => logs.push(message) });
  f.service.start();
  await f.service.call("homedAgents");
  const event = {
    type: "session.closed" as const,
    sessionId: "session-1",
    organizationId: "missing-org",
    turnId: null,
    generation: null,
    timestamp: Date.now(),
    reason: "closed" as const,
  };
  f.service.onHarnessEvent(event);
  expect(logs).toContain("Harness event has no organization runtime.");
  logs.length = 0;
  await f.service.stop();
  f.service.onHarnessEvent(event);
  expect(logs).toEqual([]);
});

async function liveServiceFixture() {
  const runtime = await runtimeFixture();
  let created = false;
  const f = await serviceFixture({
    createRuntime(...args) {
      if (created) return createAgentWorkRuntime(...args);
      created = true;
      return runtime.runtime;
    },
  });
  const serviceCleanup = cleanup;
  cleanup = async () => {
    await serviceCleanup?.();
    await runtime.close();
  };
  f.service.start();
  await f.service.call("homedAgents");
  await runtime.message();
  return { ...f, runtime };
}

test("a live local tool still works during slow routine verification", async () => {
  const f = await liveServiceFixture();
  const turn = f.runtime.turns()[0]!;
  jest.useFakeTimers();
  jest.advanceTimersByTime(sessionVerificationMs + 1);
  const pending = f.holdSession();
  const read = f.service.call("homedAgents");
  await pending.entered;
  const result = await f.service.handleLocalTool({
    tool: "save_handoff" as const,
    sessionId: turn.sessionId,
    organizationId,
    agentId,
    input: handoff,
    turn: turn.context,
  });
  pending.release();
  await read;
  expect(result).toEqual({ success: true, data: { saved: true } });
});

test("a session invalidation blocks old local tools during verification and after denial", async () => {
  const f = await liveServiceFixture();
  const turn = f.runtime.turns()[0]!;
  const request = {
    tool: "save_handoff" as const,
    sessionId: turn.sessionId,
    organizationId,
    agentId,
    input: handoff,
    turn: turn.context,
  };
  const pending = f.holdSession();
  f.sessionStatus(401);
  f.service.onRealtime(change("session"));
  await pending.entered;
  expect(await f.service.handleLocalTool(request)).toMatchObject({
    success: false,
    error: { code: "UNAVAILABLE" },
  });
  pending.release();
  await expectUnavailable(f.service);
  expect(await f.service.handleLocalTool(request)).toMatchObject({
    success: false,
    error: { code: "UNAVAILABLE" },
  });
});

test("an agents hint during slow verification promptly stops a moved live turn", async () => {
  const f = await liveServiceFixture();
  const turn = f.runtime.turns()[0]!;
  jest.useFakeTimers();
  jest.advanceTimersByTime(sessionVerificationMs + 1);
  const pending = f.holdSession();
  const read = f.service.call("homedAgents");
  await pending.entered;
  f.runtime.control.release(turn.turnId);
  f.service.onRealtime(change("agents"));
  pending.release();
  await read;
  await f.runtime.advance(300);
  expect(f.runtime.nativeSessions()).toEqual([]);
  expect(f.runtime.runtime.liveTurnIds()).toEqual([]);
  expect(f.runtime.hostCalls("finish")).toEqual([]);
});

test("stop drains an in-flight verification without opening a runtime", async () => {
  const f = await serviceFixture();
  const pending = f.holdSession();
  f.service.start();
  await pending.entered;
  const stopping = f.service.stop();
  pending.release();
  await stopping;
  await expectUnavailable(f.service);
  expect(f.registeredOrganizations).toEqual([]);
});

test("stop waits for runtime startup and closes it only once", async () => {
  const f = await serviceFixture();
  const pending = f.holdRegistration();
  f.service.start();
  await pending.entered;
  expect(await f.service.handleLocalTool(unscopedLocalCall)).toMatchObject({
    success: false,
    error: { code: "UNAVAILABLE" },
  });
  let stopped = false;
  const first = f.service.stop().then(() => {
    stopped = true;
  });
  const second = f.service.stop();
  await flush();
  expect(stopped).toBe(false);
  pending.release();
  await Promise.all([first, second]);
  expect(f.closedOrganizations).toEqual(["org-1"]);
  await expectUnavailable(f.service);
});

test("start during stop waits for retirement before opening another runtime", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  const pending = f.holdClose();
  const stopping = f.service.stop();
  await pending.entered;
  f.service.start();
  await expectUnavailable(f.service);
  pending.release();
  await stopping;
  await f.service.call("homedAgents");
  expect(f.registeredOrganizations).toHaveLength(2);
});

test("account replacement can finish while the previous session request is still blocked", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  const previous = f.holdSession();
  try {
    f.service.onRealtime(change("session"));
    await previous.entered;
    f.account("user-2");
    f.organization("org-2");
    const replacement = f.holdSession();
    replacement.release();
    f.service.onRealtime(change("session"));
    await f.service.call("homedAgents");
    expect(f.closedOrganizations).toEqual(["org-1"]);
    expect(f.registeredOrganizations).toEqual(["org-1", "org-2"]);
  } finally {
    previous.release();
  }
});

test("a session change during verification retries instead of dropping the change", async () => {
  const f = await serviceFixture();
  const pending = f.holdSession();
  f.service.start();
  await pending.entered;
  f.organization("org-2");
  f.service.onRealtime(change("organization"));
  pending.release();
  await f.service.call("homedAgents");
  expect(f.sessionChecks()).toBe(2);
  expect(f.registeredOrganizations).toEqual(["org-2"]);
  expect(f.syncedOrganizations.length).toBeGreaterThan(0);
  expect(f.syncedOrganizations.every((id) => id === "org-2")).toBe(true);
});

test("a completed stop can restart agent work", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await f.service.stop();
  f.service.start();
  await f.service.call("homedAgents");
  expect(f.registeredOrganizations).toHaveLength(2);
  expect(f.closedOrganizations).toEqual(["org-1"]);
});

test("the outgoing account's vault stays open until MCP cleanup finishes", async () => {
  const closing = gate();
  let closed = false;
  const f = await serviceFixture({
    resetConnections: () => closing.wait(),
    async openStore(path, migrationsDirectory) {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      return observeClose(store, () => {
        closed = true;
      });
    },
  });
  f.service.start();
  await f.service.call("homedAgents");
  f.account("user-2");
  f.service.onRealtime(change("session"));
  const replacement = f.service.call("homedAgents");
  try {
    await closing.entered;
    expect(closed).toBe(false);
    expect(f.registeredOrganizations).toHaveLength(1);
  } finally {
    closing.release();
  }
  await replacement;
  expect(closed).toBe(true);
  expect(f.registeredOrganizations).toHaveLength(2);
});

test("an account change retires the old runtime even in the same organization", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  f.account("user-2");
  f.service.onRealtime(change("session"));
  await f.service.call("homedAgents");
  expect(f.closedOrganizations).toEqual(["org-1"]);
  expect(f.registeredOrganizations).toHaveLength(2);
});

test("another stop cancels a queued restart", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  const pending = f.holdClose();
  const stopping = f.service.stop();
  await pending.entered;
  f.service.start();
  const cancelled = f.service.stop();
  pending.release();
  await Promise.all([stopping, cancelled]);
  await expectUnavailable(f.service);
  expect(f.registeredOrganizations).toEqual(["org-1"]);
});

test("a workspace change during retirement cannot publish the superseded workspace", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  const pending = f.holdClose();
  f.organization("org-2");
  f.service.onRealtime(change("organization"));
  await pending.entered;
  expect(await f.service.handleLocalTool(unscopedLocalCall)).toMatchObject({
    success: false,
    error: { code: "UNAVAILABLE" },
  });
  f.organization("org-3");
  f.service.onRealtime(change("organization"));
  pending.release();
  await f.service.call("homedAgents");
  expect(f.registeredOrganizations).toEqual(["org-1", "org-3"]);
  expect(f.closedOrganizations).toEqual(["org-1"]);
  expect(f.syncedOrganizations).not.toContain("org-2");
});

test("stop closes a store whose open completes late without starting its runtime", async () => {
  const pending = gate();
  const opening = heldOpen(pending);
  const f = await serviceFixture({ openStore: opening.openStore });
  try {
    f.service.start();
    await pending.entered;
    const stopping = f.service.stop();
    pending.release();
    await stopping;
    expect(opening.closed()).toBe(1);
    expect(f.registeredOrganizations).toEqual([]);
    await expectUnavailable(f.service);
  } finally {
    pending.release();
  }
});

for (const [subject, domain] of [
  ["a workspace", "organization"],
  ["an account", "session"],
] as const) {
  test(`${subject} change during store open closes the stale store before replacement`, async () => {
    const pending = gate();
    const opening = heldOpen(pending);
    const f = await serviceFixture({ openStore: opening.openStore });
    try {
      f.service.start();
      await pending.entered;
      if (domain === "session") f.account("user-2");
      f.organization("org-2");
      f.service.onRealtime(change(domain));
      pending.release();
      await f.service.call("homedAgents");
      expect(opening.closed()).toBe(1);
      expect(f.registeredOrganizations).toEqual(["org-2"]);
      expect([...new Set(f.syncedOrganizations)]).toEqual(["org-2"]);
    } finally {
      pending.release();
    }
  });
}

test("stop drains transcript retention before closing the account store", async () => {
  const pending = gate();
  let closed = 0;
  const f = await serviceFixture({
    async openStore(path, migrationsDirectory) {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      const prune = store.events.pruneFinished;
      store.events.pruneFinished = async (...args) => {
        await pending.wait();
        return prune(...args);
      };
      return observeClose(store, () => closed++);
    },
  });
  try {
    f.service.start();
    await f.service.call("homedAgents");
    await pending.entered;
    let stopped = false;
    const stopping = f.service.stop().then(() => {
      stopped = true;
    });
    await flush();
    expect(closed).toBe(0);
    expect(stopped).toBe(false);
    pending.release();
    await stopping;
    expect(closed).toBe(1);
    expect(f.closedOrganizations).toEqual(["org-1"]);
    await expectUnavailable(f.service);
  } finally {
    pending.release();
  }
});

test("failed account startup closes partial runtimes and its store before retry", async () => {
  let closed = 0;
  let fail = true;
  const f = await serviceFixture({
    async openStore(path, migrationsDirectory) {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      return observeClose(store, () => closed++);
    },
    createRuntime(...args) {
      if (args[0].organizationId === "org-2" && fail) {
        fail = false;
        throw new Error("Runtime unavailable.");
      }
      return createAgentWorkRuntime(...args);
    },
  });
  f.homeAgentsIn("org-1", "org-2");
  f.service.start();
  await expectUnavailable(f.service);
  expect(closed).toBe(1);
  expect(f.closedOrganizations).toEqual(["org-1"]);
  expect(f.registeredOrganizations).toEqual([]);
  await f.service.call("homedAgents");
  expect(f.registeredOrganizations).toHaveLength(2);
  expect([...new Set(f.syncedOrganizations)].sort()).toEqual(["org-1", "org-2"]);
  await f.service.stop();
  expect(closed).toBe(2);
});

test("account retirement drains the old heartbeat before starting replacement runtimes", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  const pending = f.holdHeartbeat();
  try {
    await advanceTimersAsync(60_000);
    await pending.entered;
    f.account("user-2");
    f.organization("org-2");
    f.service.onRealtime(change("session"));
    const replacement = f.service.call("homedAgents");
    await flush();
    expect(f.registeredOrganizations).toEqual(["org-1"]);
    pending.release();
    await replacement;
    expect(f.closedOrganizations).toEqual(["org-1"]);
    expect(f.registeredOrganizations).toEqual(["org-1", "org-2"]);
    await f.service.stop();
    const heartbeats = f.heartbeats();
    await advanceTimersAsync(60_000);
    expect(f.heartbeats()).toBe(heartbeats);
  } finally {
    pending.release();
  }
});

test("agent work reuses the verified session until a session, access or organization hint or ready", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  expect(f.sessionChecks()).toBe(1);

  for (let index = 0; index < 3; index++) {
    await f.service.call("homedAgents");
    f.service.onRealtime(change("agent-work"));
  }
  await flush();
  expect(f.sessionChecks()).toBe(1);

  for (const domain of ["session", "access", "organization"] as const) {
    f.service.onRealtime(change(domain));
    await f.service.call("homedAgents");
  }
  f.service.onRealtime({ version: 1, type: "ready" });
  await f.service.call("homedAgents");
  await flush();
  expect(f.sessionChecks()).toBe(5);
  expect(f.memberChecks()).toBe(5);
});

test("a reconnect refreshes agent settings once before reconciling work", async () => {
  let reads = 0;
  const f = await serviceFixture({
    async openStore(path, migrationsDirectory) {
      const store = await AgentWorkStore.open(path, migrationsDirectory);
      const read = store.nativeSessions.openForAgent;
      store.nativeSessions.openForAgent = (...args) => {
        reads++;
        return read(...args);
      };
      return store;
    },
  });
  f.homeAgentsIn("org-1");
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  const before = reads;
  const reconciles = f.syncedOrganizations.length;
  f.service.onRealtime({ version: 1, type: "ready" });
  await f.service.call("homedAgents");
  await flush();
  expect(f.syncedOrganizations.length).toBe(reconciles + 1);
  expect(reads - before).toBe(1);
});

test("confirmed session denial blocks access to the previous local runtime", async () => {
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  f.sessionStatus(401);
  f.service.onRealtime(change("session"));
  await Promise.resolve(expect(f.service.call("homedAgents")).rejects.toThrow("Sign in"));
});

test("a server outage preserves the recoverable local runtime", async () => {
  const f = await serviceFixture();
  f.service.start();
  const before = await f.service.call("homedAgents");
  f.sessionStatus(503);
  f.service.onRealtime(change("session"));
  expect(await f.service.call("homedAgents")).toEqual(before);
});

test("a server call denied with UNAUTHENTICATED verifies the session again", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  expect(f.sessionChecks()).toBe(1);

  f.deniedOnce.add("/api/v1/agent-work/host/reconcile");
  const invalidated = f.invalidated();
  f.service.onRealtime(change("agent-work"));
  await advanceTimersAsync(300);
  await invalidated;
  expect(f.deniedOnce.size).toBe(0);
  await f.service.call("homedAgents");
  expect(f.sessionChecks()).toBe(2);
});

test("the installation sends one heartbeat a minute however many organizations run here", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.homeAgentsIn("org-1", "org-2");
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  expect([...new Set(f.syncedOrganizations)].sort()).toEqual(["org-1", "org-2"]);
  const before = f.heartbeats();
  await advanceTimersAsync(60_000);
  await flush();
  // One heartbeat renews the leases of every organization: the device is the installation's.
  expect(f.heartbeats()).toBe(before + 1);
  await f.service.stop();
  await advanceTimersAsync(60_000);
  expect(f.heartbeats()).toBe(before + 1);
});

test("an idle host reconciles every 30 seconds only while realtime is not live", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  f.service.onRealtime({ version: 1, type: "ready" });
  await flush();
  const live = f.syncedOrganizations.length;
  for (let tick = 0; tick < 4; tick++) {
    await advanceTimersAsync(30_000);
    await flush();
  }
  expect(f.syncedOrganizations).toHaveLength(live);
  f.service.onRealtime({ type: "status", status: "disconnected" });
  await advanceTimersAsync(30_000);
  await flush();
  expect(f.syncedOrganizations).toHaveLength(live + 1);
});

test("an agent-work hint of one workspace wakes only that workspace's runtime", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.homeAgentsIn("org-1", "org-2");
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  const before = f.syncedOrganizations.length;
  f.service.onRealtime({
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org-1",
    domain: "agent-work",
    workOrganizationId: "org-2",
  });
  await advanceTimersAsync(300);
  await flush();
  expect(f.syncedOrganizations.slice(before)).toEqual(["org-2"]);
});

test("the host ignores agent-work hints that its own calls or desktop presence caused", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  const before = f.syncedOrganizations.length;
  for (const scope of ["host", "host-attention", "devices"] as const)
    f.service.onRealtime({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org-1",
      domain: "agent-work",
      scope,
    });
  await advanceTimersAsync(300);
  await flush();
  // Baseline: a desktop coming online or going offline reconciled every runtime.
  expect(f.syncedOrganizations).toHaveLength(before);
  f.service.onRealtime(change("agent-work"));
  await advanceTimersAsync(300);
  await flush();
  expect(f.syncedOrganizations).toHaveLength(before + 1);
});

test("a claimed turn of an agent the cached catalog does not list reads the catalog again", async () => {
  jest.useFakeTimers();
  const f = await serviceFixture();
  f.service.start();
  await f.service.call("homedAgents");
  await flush();
  const before = f.catalogReads();
  expect(before).toBeGreaterThan(0);

  const sessionId = "00000000-0000-4000-8000-0000000000e1";
  f.claims.push({
    turn: {
      id: "00000000-0000-4000-8000-0000000000f1",
      userAgentId: "00000000-0000-4000-8000-0000000000a1",
      sessionId,
      folderKey: "main:00000000-0000-4000-8000-0000000000a1",
      kind: "interactive",
      status: "assigned",
      attempt: 1,
      generation: 1,
      handoff: false,
      interruption: null,
      recoveries: 0,
      autoContinue: true,
      resumesTurnId: null,
      leaseExpiresAt: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
    },
    session: {
      id: sessionId,
      userAgentId: "00000000-0000-4000-8000-0000000000a1",
      key: "dm:00000000-0000-4000-8000-0000000000c1",
      kind: "dm",
      status: "working",
      origin: { conversationId: "00000000-0000-4000-8000-0000000000c1", threadId: null },
      destination: null,
      resetGeneration: 0,
      resetReason: null,
    },
    items: [],
  });
  const catalogRead = f.requested("/api/v1/agents/list");
  f.service.onRealtime(change("agent-work"));
  await advanceTimersAsync(300);
  await catalogRead;
  expect(f.claims).toHaveLength(0);
  expect(f.catalogReads()).toBe(before + 1);
});

test("runs agents in every organization they are homed for, not only the active one", async () => {
  const f = await serviceFixture();
  f.homeAgentsIn("org-2");
  f.service.start();
  await f.service.call("homedAgents");
  expect([...new Set(f.syncedOrganizations)].sort()).toEqual(["org-1", "org-2"]);
  // Switching the window to another workspace keeps the homed organization's agents running.
  f.organization("org-3");
  f.service.onRealtime(change("session"));
  await f.service.call("homedAgents");
  expect(f.closedOrganizations).toEqual(["org-1"]);
  expect(f.syncedOrganizations).toContain("org-3");
});

test("events from a retiring organization do not report a missing runtime", async () => {
  const logs: string[] = [];
  let closing = () => {};
  const f = await serviceFixture({
    log: (message) => logs.push(message),
    createRuntime: (...args) => {
      const runtime = createAgentWorkRuntime(...args);
      return {
        ...runtime,
        async shutdown() {
          closing();
          await runtime.shutdown();
        },
      };
    },
  });
  closing = () =>
    f.service.onHarnessEvent({
      type: "session.closed",
      reason: "closed",
      organizationId: "org-2",
      sessionId: "old-session",
      turnId: null,
      generation: null,
      timestamp: Date.now(),
    });
  f.homeAgentsIn("org-2");
  f.service.start();
  await f.service.call("homedAgents");
  f.homeAgentsIn();
  f.service.onRealtime(change("agents"));
  await flush();
  await f.service.call("homedAgents");
  expect(f.closedOrganizations).toEqual(["org-2"]);
  expect(logs).not.toContain("Harness event has no organization runtime.");
});

test("local tools reach the runtime of the call's organization", async () => {
  const calls: [string, LocalToolRequest][] = [];
  const f = await serviceFixture({
    createRuntime: (...args) => {
      const runtime = createAgentWorkRuntime(...args);
      return {
        ...runtime,
        handleLocalTool(request) {
          calls.push([args[0].organizationId, request]);
          return runtime.handleLocalTool(request);
        },
      };
    },
  });
  f.homeAgentsIn("org-2");
  f.service.start();
  await f.service.call("homedAgents");
  const code = async (organization: string) => {
    const result = await f.service.handleLocalTool({
      ...unscopedLocalCall,
      organizationId: organization,
    });
    return result.success ? null : result.error.code;
  };
  // org-2's runtime answers for its unknown turn; org-4 runs nothing here.
  expect(await code("org-2")).toBe("FORBIDDEN");
  expect(await code("org-4")).toBe("UNAVAILABLE");
  expect(calls).toEqual([["org-2", { ...unscopedLocalCall, organizationId: "org-2" }]]);
});

test("an approval wait ends at its organization's agent-work change, and only while realtime is live", async () => {
  const f = await serviceFixture();
  expect(f.service.nextChange("org-1", 60_000)).toBeNull();
  f.service.onRealtime({ version: 1, type: "ready" });
  let woke = 0;
  void f.service.nextChange("org-1", 60_000)!.then(() => woke++);
  const work = (scope?: "activity", workOrganizationId = "org-1"): RealtimeUpdate => {
    const event: Extract<RealtimeUpdate, { type: "change" }> = {
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: null,
      domain: "agent-work",
      workOrganizationId,
    };
    if (scope) event.scope = scope;
    return event;
  };
  f.service.onRealtime(work("activity"));
  f.service.onRealtime(work(undefined, "org-2"));
  await flush();
  expect(woke).toBe(0);
  f.service.onRealtime(work());
  await flush();
  expect(woke).toBe(1);
  f.service.onRealtime({ type: "status", status: "disconnected" });
  expect(f.service.nextChange("org-1", 60_000)).toBeNull();
});
