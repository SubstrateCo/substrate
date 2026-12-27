import type { AppSettings } from "@substrate/contracts/apps";
import { ApiError } from "@substrate/contracts/http-result";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryDefaults } from "../../defaults";
import { queryKeys } from "../../keys";
import { organizationAppsOptions } from "../../organizations/apps/apps";
import { currentOrganizationQueryOptions } from "../../organizations/options";
import { coveredReady, testRealtimeCache } from "../test-support";
import * as apiClient from "@/api/client";
import { afterEach, beforeEach, expect, mock, vi, test } from "bun:test";

const workspaceFetch = vi.fn<(...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>>();
await mock.module("@/api/client", () => ({
  ...apiClient,
  api: apiClient.createApi(
    Object.assign(workspaceFetch, { preconnect: globalThis.fetch.preconnect }),
    { wrap: (fetch) => fetch },
  ).api.v1,
}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("a reconnect reads each active query once, through the realtime resync", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaults, staleTime: 0, retry: false } },
  });
  client.mount();
  const reads = { messages: 0, apps: 0 };
  const settings: AppSettings = { organizationId: "org", enabledApps: [] };
  const readMessages = async () => {
    reads.messages++;
    return ["message"];
  };
  const readApps = async () => {
    reads.apps++;
    return settings;
  };
  const observers = [
    new QueryObserver(client, {
      queryKey: queryKeys.messages("org", "conversation"),
      initialData: ["message"],
      queryFn: readMessages,
    }),
    new QueryObserver(client, {
      ...organizationAppsOptions("org", "user"),
      initialData: settings,
      queryFn: readApps,
    }),
  ];
  const stops = observers.map((observer) => observer.subscribe(() => {}));
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(coveredReady());
    await advanceTimersAsync(100);
    reads.messages = 0;
    reads.apps = 0;
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await advanceTimersAsync(100);
    await cache.receive(coveredReady());
    await advanceTimersAsync(100);
    expect(reads).toEqual({ messages: 1, apps: 1 });
  } finally {
    onlineManager.setOnline(true);
    cache.dispose();
    stops.forEach((stop) => stop());
    client.unmount();
    client.clear();
  }
});

test("overlapping timer, focus and visibility reconciliations keep content visible and share one recovery read", async () => {
  const client = new QueryClient();
  const key = queryKeys.messages("org", "conversation");
  const response = Promise.withResolvers<string[]>();
  let reads = 0;
  let routes = 0;
  const read = () => {
    reads++;
    return response.promise;
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    initialData: ["visible"],
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    revalidate: async () => {
      routes++;
    },
  });
  try {
    const pending = [cache.reconcile(), cache.reconcile(), cache.reconcile()];
    expect(observer.getCurrentResult().data).toEqual(["visible"]);
    response.resolve(["visible", "missed hint recovered"]);
    await Promise.all(pending);
    expect(reads).toBe(1);
    expect(routes).toBe(1);
    expect(observer.getCurrentResult().data).toEqual(["visible", "missed hint recovered"]);
  } finally {
    response.resolve([]);
    cache.dispose();
    stop();
    client.clear();
  }
});

test("reconciliation skips a full read soon after a fresh one, and reads again once it is old or failed", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let reads = 0;
  let fail = false;
  const read = async () => {
    reads++;
    if (fail) throw new Error("Unavailable");
    return ["visible"];
  };
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.messages("org", "conversation"),
    initialData: ["visible"],
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    reconcileEveryMs: 1000,
  });
  try {
    await cache.reconcile();
    expect(reads).toBe(1);
    await advanceTimersAsync(900);
    await cache.reconcile();
    expect(reads).toBe(1);
    await advanceTimersAsync(100);
    fail = true;
    await cache.reconcile();
    expect(reads).toBe(2);
    fail = false;
    await cache.reconcile();
    expect(reads).toBe(3);
  } finally {
    cache.dispose();
    stop();
    client.clear();
  }
});

test("reconciliation skips a full read soon after the socket's ready", async () => {
  const client = new QueryClient();
  let reads = 0;
  const read = async () => {
    reads++;
    return ["visible"];
  };
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.messages("org", "conversation"),
    initialData: ["visible"],
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(coveredReady());
    await cache.reconcile();
    expect(reads).toBe(0);
  } finally {
    cache.dispose();
    stop();
    client.clear();
  }
});

test("resync reads each active query once", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reads = new Map<string, number>();
  const observe = (name: string, queryKey: readonly unknown[]) => {
    const observer = new QueryObserver(client, {
      queryKey,
      staleTime: Infinity,
      queryFn: async () => {
        reads.set(name, (reads.get(name) ?? 0) + 1);
        return [name];
      },
    });
    return observer.subscribe(() => {});
  };
  const unsubscribe = [
    observe("messages", queryKeys.messages("org", "conversation")),
    observe("session", queryKeys.session),
    observe("release", ["desktop", "release"]),
  ];
  const cache = testRealtimeCache(client);
  try {
    await advanceTimersAsync(0);
    reads.clear();
    await cache.resync();
    expect(Object.fromEntries(reads)).toEqual({ messages: 1, session: 1, release: 1 });
  } finally {
    cache.dispose();
    for (const stop of unsubscribe) stop();
    client.clear();
  }
});

test.each(["resync", "reconcile"] as const)(
  "%s keeps content visible while it rechecks access, then removes it when denied",
  async (method) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = queryKeys.messages("org", "private");
    client.setQueryData(key, ["formerly visible"]);
    const denied = Promise.withResolvers<string[]>();
    const queryFn = () => denied.promise;
    const observer = new QueryObserver(client, {
      queryKey: key,
      staleTime: Infinity,
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => {});
    const cache = testRealtimeCache(client);
    try {
      const pending = cache[method]();
      expect(observer.getCurrentResult().data).toEqual(["formerly visible"]);
      expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
      denied.reject(Object.assign(new Error("Access denied"), { status: 403 }));
      await pending;
      expect(observer.getCurrentResult().data).toBeUndefined();
      expect(client.getQueryData(key)).toBeUndefined();
    } finally {
      cache.dispose();
      unsubscribe();
      client.clear();
    }
  },
);

test("reconciliation discovers a committed message without a change hint or reconnect", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = queryKeys.messages("org", "conversation");
  let stored = ["first"];
  const read = async () => stored;
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await observer.refetch();
    stored = ["first", "committed without a hint"];
    await cache.reconcile();
    expect(observer.getCurrentResult().data).toEqual(stored);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("reconciliation reports failed reads and returns to fresh after recovery", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let available = false;
  const health: string[] = [];
  const key = queryKeys.messages("org", "conversation");
  client.setQueryData(key, ["last known message"]);
  const read = async () => {
    if (!available) throw new Error("Temporary outage");
    return ["recovered message"];
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    onHealth: (value) => health.push(value),
  });
  try {
    await cache.reconcile();
    expect(health.at(-1)).toBe("stale");
    expect(observer.getCurrentResult().data).toEqual(["last known message"]);
    available = true;
    await cache.reconcile();
    expect(health.at(-1)).toBe("fresh");
    expect(observer.getCurrentResult().data).toEqual(["recovered message"]);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("reconciliation clears revoked messages when a request already in flight fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = queryKeys.messages("org", "private");
  client.setQueryData(key, ["private message"]);
  const denied = Promise.withResolvers<string[]>();
  const queryFn = () => denied.promise;
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    queryFn,
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    const fetching = observer.refetch();
    const pending = cache.reconcile();
    denied.reject(Object.assign(new Error("Forbidden"), { status: 403 }));
    let failure: unknown;
    try {
      await pending;
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ message: "Forbidden" });
    await fetching;
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(client.getQueryData(key)).toBeUndefined();
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("reconciliation keeps unmounted history cached but stale, so its next view reads it again", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const messages = queryKeys.messages("org", "revoked");
  const other = queryKeys.messages("other", "private");
  client.setQueryData(messages, ["formerly accessible"]);
  client.setQueryData(other, ["another workspace"]);
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.conversations("org"),
    initialData: [{ id: "revoked" }],
    staleTime: Infinity,
    queryFn: async () => [],
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.reconcile();
    expect(observer.getCurrentResult().data).toEqual([]);
    expect(client.getQueryData(messages)).toEqual(["formerly accessible"]);
    expect(client.getQueryState(messages)?.isInvalidated).toBe(true);
    expect(client.getQueryData(other)).toEqual(["another workspace"]);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("a resync reads the app settings only through the current workspace, which carries them", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaults, staleTime: 0, retry: false } },
  });
  client.mount();
  const reads = { workspace: 0, apps: 0 };
  let enabledApps: AppSettings["enabledApps"] = [];
  workspaceFetch.mockImplementation(async () => {
    reads.workspace++;
    // SAFETY: this fixture only needs the settings carried by the current workspace.
    return Response.json({
      success: true,
      data: { name: "Org", apps: { organizationId: "org", enabledApps } },
    });
  });
  const readApps = async () => {
    reads.apps++;
    return { organizationId: "org", enabledApps } satisfies AppSettings;
  };
  const observers = [
    new QueryObserver(client, {
      ...currentOrganizationQueryOptions("org"),
    }),
    new QueryObserver(client, {
      ...organizationAppsOptions("org", "user"),
      initialData: { organizationId: "org", enabledApps },
      queryFn: readApps,
    }),
  ];
  const stops = observers.map((observer) => observer.subscribe(() => {}));
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(coveredReady());
    await advanceTimersAsync(100);
    reads.workspace = 0;
    reads.apps = 0;
    enabledApps = ["calendar"];
    await cache.receive(coveredReady());
    await advanceTimersAsync(100);
    expect(reads).toEqual({ workspace: 1, apps: 0 });
    expect(client.getQueryData<AppSettings>(queryKeys.organizationApps("org", "user"))).toEqual({
      organizationId: "org",
      enabledApps: ["calendar"],
    });
  } finally {
    workspaceFetch.mockReset();
    cache.dispose();
    stops.forEach((stop) => stop());
    client.unmount();
    client.clear();
  }
});

test("a denied current-workspace read also clears the app settings it carries", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const cache = testRealtimeCache(client);
  const appsKey = queryKeys.organizationApps("org", "user");
  client.setQueryData<AppSettings>(appsKey, { organizationId: "org", enabledApps: ["calendar"] });
  const denied = async () => {
    throw new ApiError("FORBIDDEN", "No access.", 403);
  };
  try {
    await client
      .query({ queryKey: queryKeys.organizationSummary("org"), queryFn: denied })
      .catch(() => {});
    expect(client.getQueryData(appsKey)).toBeUndefined();
  } finally {
    cache.dispose();
    client.clear();
  }
});
