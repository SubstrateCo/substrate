import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { testRealtimeCache } from "../test-support";
import { privateQueries, recheckPrivate, resetPrivate } from "./private-access";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const access = () =>
  ({
    version: 1,
    type: "change",
    domain: "access",
    organizationId: "org",
    id: crypto.randomUUID(),
  }) as const;

for (const change of ["recheck", "revoke"]) {
  test(`${change} clears 100 unmounted private records in at most four cache passes`, async () => {
    const client = new QueryClient();
    const keys = Array.from({ length: 100 }, (_, i) => queryKeys.project("org", String(i)));
    for (const key of keys) client.setQueryData(key, "private");
    const other = queryKeys.project("other", "0");
    client.setQueryData(other, "other");
    const scans = vi.spyOn(client.getQueryCache(), "getAll");
    const matches = privateQueries("org", "user");
    try {
      if (change === "recheck") await recheckPrivate(client, matches);
      else await resetPrivate(client, "org", matches);
      expect(keys.every((key) => !client.getQueryState(key))).toBe(true);
      expect(client.getQueryData(other)).toBe("other");
      expect(scans.mock.calls.length).toBeLessThanOrEqual(4);
    } finally {
      scans.mockRestore();
      client.clear();
    }
  });
}

test("forbidden resets preserve mounted observers for a later authorized ready resync", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  client.setQueryData(key, ["private project"]);
  let allowed = false;
  const read = async () => {
    if (!allowed) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return ["authorized project"];
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    retry: false,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.forbidden();
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(client.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(1);
    allowed = true;
    await cache.receive({ version: 1, type: "ready" });
    expect(observer.getCurrentResult().data).toEqual(["authorized project"]);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("access resets mounted queries without detaching the view, then clears revoked data", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  const inactive = queryKeys.project("org", "unmounted");
  client.setQueryData(key, ["old private project"]);
  client.setQueryData(inactive, "private detail");
  let allowed = true;
  const read = async () => {
    if (!allowed) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return ["newly granted project"];
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    retry: false,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(access());
    expect(observer.getCurrentResult().data).toEqual(["newly granted project"]);
    expect(client.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(1);
    expect(client.getQueryData(inactive)).toBeUndefined();
    allowed = false;
    await cache.receive(access());
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(observer.getCurrentResult().status).toBe("error");
    expect(client.getQueryData(key)).toBeUndefined();
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("access events keep mounted data on screen while it is read again", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  client.setQueryData(key, ["visible project"]);
  const reads: ReturnType<typeof Promise.withResolvers<string[]>>[] = [];
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    retry: false,
    queryFn: () => {
      reads.push(Promise.withResolvers<string[]>());
      return reads.at(-1)!.promise;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    const first = cache.receive(access());
    await advanceTimersAsync(0);
    expect(observer.getCurrentResult().data).toEqual(["visible project"]);
    expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
    reads.at(-1)!.resolve(["visible project", "granted project"]);
    await first;
    expect(observer.getCurrentResult().data).toEqual(["visible project", "granted project"]);
    const second = cache.receive(access());
    await advanceTimersAsync(0);
    reads.at(-1)!.reject(Object.assign(new Error("Unavailable"), { status: 503 }));
    await second;
    expect(observer.getCurrentResult().status).toBe("error");
    expect(observer.getCurrentResult().data).toEqual(["visible project", "granted project"]);
  } finally {
    for (const read of reads) read.resolve([]);
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("any denied read clears its data, within the connected workspace only", async () => {
  const client = new QueryClient();
  const own = queryKeys.projects("org");
  const other = queryKeys.projects("other");
  const denied = async () => {
    throw Object.assign(new Error("Forbidden"), { status: 403 });
  };
  client.setQueryData(own, ["private project"]);
  client.setQueryData(other, ["other workspace project"]);
  const cache = testRealtimeCache(client);
  try {
    const read = (queryKey: readonly unknown[]) =>
      client.query({ queryKey, queryFn: denied, retry: false, staleTime: 0 }).catch(() => {});
    await read(own);
    await read(other);
    expect(client.getQueryData(own)).toBeUndefined();
    expect(client.getQueryData(other)).toEqual(["other workspace project"]);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("revocation clears reactor pages without replacing their infinite-query shape with a message array", async () => {
  const client = new QueryClient();
  const key = queryKeys.messageReactions("org", "conversation", "message");
  const data = {
    pages: [{ items: [{ name: "Private reactor" }], nextCursor: null }],
    pageParams: [undefined],
  };
  client.setQueryData(key, data);
  const seen: unknown[] = [];
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    retry: false,
    queryFn: () => Promise.reject(Object.assign(new Error("Access denied"), { status: 403 })),
  });
  const unsubscribe = observer.subscribe((result) => {
    seen.push(result.data);
  });
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(access());
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(seen.some(Array.isArray)).toBe(false);
    expect(client.getQueryData(key)).toBeUndefined();
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("a later revocation cancels a slow access reset and cannot be overwritten by its old grant", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  client.setQueryData(key, ["private project"]);
  const oldGrant = Promise.withResolvers<string[]>();
  let reads = 0;
  const read = () => {
    reads++;
    return reads === 1
      ? oldGrant.promise
      : Promise.reject(Object.assign(new Error("Forbidden"), { status: 403 }));
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    retry: false,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    const first = cache.receive(access());
    await advanceTimersAsync(0);
    expect(reads).toBe(1);
    const second = cache.receive(access());
    await advanceTimersAsync(0);
    expect(reads).toBe(2);
    expect(observer.getCurrentResult().data).toBeUndefined();
    oldGrant.resolve(["obsolete granted project"]);
    await Promise.all([first, second]);
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(observer.getCurrentResult().status).toBe("error");
    expect(observer.getCurrentResult().fetchStatus).toBe("idle");
  } finally {
    oldGrant.resolve([]);
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("an access change during a batched refresh still reads an account query whose earlier read was in flight", async () => {
  const client = new QueryClient();
  const key = queryKeys.agents("user");
  const first = Promise.withResolvers<string[]>();
  let reads = 0;
  const read = async () => (++reads === 1 ? first.promise : ["after change"]);
  const observer = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    retry: false,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await cache.receive({
      version: 1,
      type: "change",
      domain: "agents",
      organizationId: "org",
      id: crypto.randomUUID(),
    });
    await advanceTimersAsync(25);
    const reset = cache.receive(access());
    first.resolve(["before change"]);
    await reset;
    await advanceTimersAsync(25);
    expect(reads).toBe(2);
    expect(client.getQueryData(key)).toEqual(["after change"]);
  } finally {
    first.resolve([]);
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("an access event during route revalidation clears newly loaded private data and queues revalidation", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  client.setQueryData(key, ["private project"]);
  const route = Promise.withResolvers<void>();
  let routes = 0;
  const cache = testRealtimeCache(client, {
    revalidate: async () => {
      routes++;
      if (routes === 1) await route.promise;
    },
  });
  try {
    const first = cache.receive(access());
    await advanceTimersAsync(0);
    expect(routes).toBe(1);
    client.setQueryData(key, ["new private snapshot"]);
    const second = cache.receive(access());
    await advanceTimersAsync(0);
    expect(client.getQueryData(key)).toBeUndefined();
    route.resolve();
    await Promise.all([first, second]);
    expect(routes).toBe(2);
  } finally {
    route.resolve();
    cache.dispose();
    client.clear();
  }
});
