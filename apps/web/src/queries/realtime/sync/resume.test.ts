import type { AppSettings } from "@substrate/contracts/apps";
import type { RealtimeEvent, RealtimeReplay } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryDefaults } from "../../defaults";
import { queryKeys } from "../../keys";
import { organizationAppsOptions } from "../../organizations/apps/apps";
import { coveredReady, testRealtimeCache } from "../test-support";
import { afterEach, beforeEach, expect, setSystemTime, test, vi } from "bun:test";

beforeEach(() => {
  vi.useFakeTimers();
  setSystemTime(new Date(2026, 0, 5, 9));
});
afterEach(() => vi.useRealTimers());

type Change = RealtimeReplay["changes"][number];

const change = (domain: Change["domain"]): Change => ({
  version: 1,
  type: "change",
  id: crypto.randomUUID(),
  organizationId: "org",
  domain,
  ageMs: 0,
});

const resumed = (changes: Change[] = []): Extract<RealtimeEvent, { type: "ready" }> => ({
  version: 1,
  type: "ready",
  replay: { coveredMs: 0, changes },
  resumed: true,
});

/** A synced cache over three active views, with each view's reads counted after the first sync. */
async function syncedWorkspace(options: Parameters<typeof testRealtimeCache>[1] = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaults, staleTime: 0, retry: false } },
  });
  client.mount();
  const reads = { messages: 0, projects: 0, apps: 0 };
  const settings: AppSettings = { organizationId: "org", enabledApps: [] };
  const counted =
    <T>(name: keyof typeof reads, value: T) =>
    async () => {
      reads[name]++;
      return value;
    };
  const observers = [
    new QueryObserver(client, {
      queryKey: queryKeys.messages("org", "conversation"),
      initialData: ["message"],
      queryFn: counted("messages", ["message"]),
    }),
    new QueryObserver(client, {
      queryKey: queryKeys.projects("org"),
      initialData: ["project"],
      queryFn: counted("projects", ["project"]),
    }),
    new QueryObserver(client, {
      ...organizationAppsOptions("org", "user"),
      initialData: settings,
      queryFn: counted("apps", settings),
    }),
  ];
  const stops = observers.map((observer) => observer.subscribe(() => {}));
  const cache = testRealtimeCache(client, options);
  await cache.receive(coveredReady());
  await advanceTimersAsync(100);
  Object.assign(reads, { messages: 0, projects: 0, apps: 0 });
  return {
    cache,
    reads,
    [Symbol.dispose]() {
      cache.dispose();
      stops.forEach((stop) => stop());
      client.unmount();
      client.clear();
    },
  };
}

test("a resumed reconnect that missed nothing reads nothing", async () => {
  using f = await syncedWorkspace();
  await f.cache.receive(resumed());
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 0, projects: 0, apps: 0 });
});

test("a resumed reconnect reads only what its two missed hints name", async () => {
  using f = await syncedWorkspace();
  await f.cache.receive(resumed([change("tasks"), change("organization")]));
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 0, projects: 1, apps: 1 });
});

test("a reconnect the server could not resume reads every active view", async () => {
  using f = await syncedWorkspace();
  await f.cache.receive(coveredReady());
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 1, projects: 1, apps: 1 });
});

test("a replayed hint already received live is not applied twice", async () => {
  using f = await syncedWorkspace();
  const tasks = change("tasks");
  const { ageMs: _ageMs, ...live } = tasks;
  await f.cache.receive(live);
  await advanceTimersAsync(100);
  await f.cache.receive(resumed([tasks]));
  await advanceTimersAsync(100);
  expect(f.reads.projects).toBe(1);
});

test("a replayed access hint rechecks access and the session as it does live", async () => {
  const sessions: boolean[] = [];
  using f = await syncedWorkspace({
    revalidate: async (refreshSession) => {
      sessions.push(!!refreshSession);
    },
  });
  sessions.length = 0;
  await f.cache.receive(resumed([change("access")]));
  await advanceTimersAsync(100);
  expect(sessions).toContain(true);
});

test("revocation during replay stops the remaining access hints", async () => {
  const blocked = Promise.withResolvers<void>();
  let checks = 0;
  using f = await syncedWorkspace({
    revalidate: async (refreshSession) => {
      if (refreshSession && ++checks === 1) await blocked.promise;
    },
  });
  const replay = f.cache.receive(resumed([change("access"), change("access")]));
  await advanceTimersAsync(100);
  expect(checks).toBe(1);
  await f.cache.forbidden();
  blocked.resolve();
  await replay;
  expect(checks).toBe(2);
});

test("a resumed ready while the cache is still syncing reads everything", async () => {
  using f = await syncedWorkspace();
  void f.cache.receive(coveredReady());
  await f.cache.receive(resumed());
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 1, projects: 1, apps: 1 });
});

test("a return while the socket stayed live reads nothing until the last full read is an hour old", async () => {
  using f = await syncedWorkspace();
  vi.advanceTimersByTime(30 * 60_000);
  await f.cache.reconcile({ continuous: true });
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 0, projects: 0, apps: 0 });
  vi.advanceTimersByTime(30 * 60_000);
  await f.cache.reconcile({ continuous: true });
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 1, projects: 1, apps: 1 });
});

test("a return after the socket status changed still reads everything", async () => {
  using f = await syncedWorkspace();
  vi.advanceTimersByTime(10 * 60_000);
  await f.cache.reconcile({ continuous: false });
  await advanceTimersAsync(100);
  expect(f.reads).toEqual({ messages: 1, projects: 1, apps: 1 });
});
