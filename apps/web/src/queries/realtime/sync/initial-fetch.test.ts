import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { coveredReady, testChange, testRealtimeCache } from "../test-support";
import { afterEach, beforeEach, expect, spyOn, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const loadedEarlier = () => Date.now() - 60_000;

test("a missed route change uses one forced session read for an idle unobserved session", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let normalReads = 0;
  let forcedReads = 0;
  const readSession = async () => {
    normalReads++;
    return ["normal session"];
  };
  new QueryObserver(client, {
    queryKey: queryKeys.session,
    initialData: ["old session"],
    queryFn: () => readSession(),
  });
  const health: string[] = [];
  const cache = testRealtimeCache(client, {
    now: () => 200,
    onHealth: (value) => health.push(value),
    revalidate: async (forced) => {
      if (forced) {
        forcedReads++;
        client.setQueryData(queryKeys.session, ["verified session"]);
      }
    },
  });
  try {
    await cache.receive(
      coveredReady({ changes: [{ ...testChange({ domain: "session" }), ageMs: 50 }] }),
    );
    expect(normalReads).toBe(0);
    expect(forcedReads).toBe(1);
    expect(client.getQueryData(queryKeys.session)).toEqual(["verified session"]);
    expect(health).toEqual(["syncing", "fresh"]);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("a missed route change still propagates an in-flight session failure before revalidation", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const pending = Promise.withResolvers<string[]>();
  const failure = new Error("Session unavailable");
  const readSession = () => pending.promise;
  const opts = {
    queryKey: queryKeys.session,
    initialData: ["old session"],
    queryFn: () => readSession(),
  };
  const original = client.query({ ...opts, staleTime: 0 }).catch((error: Error) => error);
  const revalidate = vi.fn(async () => {});
  const cache = testRealtimeCache(client, { now: () => 200, revalidate });
  try {
    const ready = cache
      .receive(coveredReady({ changes: [{ ...testChange({ domain: "session" }), ageMs: 50 }] }))
      .catch((error: Error) => error);
    await advanceTimersAsync(0);
    pending.reject(failure);
    expect(await original).toBe(failure);
    expect(await ready).toBe(failure);
    expect(revalidate).not.toHaveBeenCalled();
  } finally {
    pending.resolve([]);
    cache.dispose();
    client.clear();
  }
});

test("a missed route change waits for an observed session replacement", async () => {
  const client = new QueryClient();
  const pending = Promise.withResolvers<string[]>();
  const readSession = () => pending.promise;
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.session,
    initialData: ["old session"],
    staleTime: Infinity,
    queryFn: () => readSession(),
  });
  const stop = observer.subscribe(() => {});
  const revalidate = vi.fn(async (_forced?: boolean) => {});
  const cache = testRealtimeCache(client, { now: () => 200, revalidate });
  try {
    const ready = cache.receive(
      coveredReady({ changes: [{ ...testChange({ domain: "session" }), ageMs: 50 }] }),
    );
    await advanceTimersAsync(0);
    expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
    expect(revalidate).not.toHaveBeenCalled();
    pending.resolve(["replacement"]);
    await ready;
    expect(revalidate).toHaveBeenCalledWith(true);
    expect(client.getQueryData(queryKeys.session)).toEqual(["replacement"]);
  } finally {
    pending.resolve([]);
    cache.dispose();
    stop();
    client.clear();
  }
});

test("a failed forced session revalidation keeps the sync unhealthy", async () => {
  const client = new QueryClient();
  new QueryObserver(client, {
    queryKey: queryKeys.session,
    initialData: ["old session"],
    queryFn: async () => ["normal session"],
  });
  const failure = new Error("Session unavailable");
  const health: string[] = [];
  const cache = testRealtimeCache(client, {
    now: () => 200,
    onHealth: (value) => health.push(value),
    revalidate: async (forced) => {
      if (forced) throw failure;
    },
  });
  try {
    const result = await cache
      .receive(coveredReady({ changes: [{ ...testChange({ domain: "session" }), ageMs: 50 }] }))
      .catch((error: Error) => error);
    expect(result).toBe(failure);
    expect(health).toEqual(["syncing", "stale"]);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("ready checks a burst of old access hints without scanning the cache per hint", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  client.setQueryData(key, ["current"]);
  const revalidate = vi.fn(async (_route?: boolean) => {});
  const cache = testRealtimeCache(client, { revalidate });
  const scans = spyOn(client.getQueryCache(), "getAll");
  try {
    const changes = Array.from({ length: 32 }, () => ({
      ...testChange({ domain: "access" }),
      ageMs: 100,
    }));
    await cache.receive(coveredReady({ changes }));
    expect(revalidate.mock.calls).toEqual([[false]]);
    expect(client.getQueryData(key)).toEqual(["current"]);
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(scans.mock.calls.length).toBeLessThanOrEqual(5);
  } finally {
    scans.mockRestore();
    cache.dispose();
    client.clear();
  }
});

for (const observed of [false, true]) {
  test(`ready starts the ${observed ? "observed" : "unobserved"} session replacement before unrelated refresh completes`, async () => {
    const client = new QueryClient();
    const session = Promise.withResolvers<string[]>();
    const projects = Promise.withResolvers<string[]>();
    let reads = 0;
    const readSession = () => {
      reads++;
      return session.promise;
    };
    const opts = {
      queryKey: queryKeys.session,
      staleTime: Infinity,
      initialData: ["old session"],
      initialDataUpdatedAt: loadedEarlier(),
      queryFn: () => readSession(),
    };
    const sessionObserver = new QueryObserver(client, opts);
    const unsubscribeSession = observed ? sessionObserver.subscribe(() => {}) : () => {};
    const readProjects = () => projects.promise;
    const projectsObserver = new QueryObserver(client, {
      queryKey: queryKeys.projects("org"),
      initialData: ["old project"],
      initialDataUpdatedAt: loadedEarlier(),
      staleTime: Infinity,
      queryFn: readProjects,
    });
    const unsubscribeProjects = projectsObserver.subscribe(() => {});
    const routed: string[][] = [];
    const cache = testRealtimeCache(client, {
      revalidate: async () => {
        routed.push(await client.query(opts));
      },
    });
    try {
      const ready = cache.receive({ version: 1, type: "ready" });
      await advanceTimersAsync(0);
      expect(reads).toBe(1);
      expect(routed).toEqual([]);
      session.resolve(["current session"]);
      await advanceTimersAsync(0);
      expect(client.getQueryData(queryKeys.session)).toEqual(["current session"]);
      expect(routed).toEqual([]);
      projects.resolve(["current project"]);
      await ready;
      expect(routed).toEqual([["current session"]]);
      expect(reads).toBe(1);
    } finally {
      session.resolve([]);
      projects.resolve([]);
      cache.dispose();
      unsubscribeSession();
      unsubscribeProjects();
      client.clear();
    }
  });
}

test("ready routes with the session read that the replay covers, without a second read", async () => {
  const client = new QueryClient();
  const initial = Promise.withResolvers<string[]>();
  let reads = 0;
  const readSession = () => {
    reads++;
    return initial.promise;
  };
  const opts = {
    queryKey: queryKeys.session,
    staleTime: Infinity,
    queryFn: () => readSession(),
  };
  const original = client.query(opts);
  const routed: string[][] = [];
  const cache = testRealtimeCache(client, {
    revalidate: async () => {
      routed.push(await client.query(opts));
    },
  });
  try {
    const ready = cache.receive(coveredReady());
    await advanceTimersAsync(0);
    expect(routed).toEqual([]);
    initial.resolve(["current session"]);
    expect(await original).toEqual(["current session"]);
    await ready;
    expect(routed).toEqual([["current session"]]);
    expect(reads).toBe(1);
  } finally {
    initial.resolve([]);
    cache.dispose();
    client.clear();
  }
});

for (const outcome of ["failure", "disposal"] as const) {
  test(`ready does not route after session replacement ${outcome}`, async () => {
    const client = new QueryClient();
    const replacement = Promise.withResolvers<string[]>();
    const failure = new Error("Session unavailable");
    let reads = 0;
    const readSession = () =>
      ++reads === 1 ? Promise.resolve(["old session"]) : replacement.promise;
    const opts = {
      queryKey: queryKeys.session,
      staleTime: Infinity,
      retry: false,
      queryFn: () => readSession(),
    };
    await client.query(opts);
    client.setQueryData(queryKeys.session, ["old session"], { updatedAt: loadedEarlier() });
    let routed = false;
    const cache = testRealtimeCache(client, {
      revalidate: async () => {
        routed = true;
      },
    });
    try {
      const ready = cache.receive({ version: 1, type: "ready" }).catch((error: Error) => error);
      await advanceTimersAsync(0);
      if (outcome === "failure") replacement.reject(failure);
      else {
        cache.dispose();
        replacement.resolve(["late session"]);
      }
      const result = await ready;
      if (outcome === "failure") expect(result).toBe(failure);
      expect(routed).toBe(false);
    } finally {
      replacement.resolve([]);
      cache.dispose();
      client.clear();
    }
  });
}

test("ready resync ignores a canceled page that has been replaced by another visible page", async () => {
  const client = new QueryClient();
  const oldPage = Promise.withResolvers<string[]>();
  const oldKey = [...queryKeys.context("org"), "notifications", "page", 20];
  const currentKey = [...queryKeys.context("org"), "notifications", "page", 5];
  const readOldPage = (signal: AbortSignal) => {
    signal.throwIfAborted();
    return oldPage.promise;
  };
  const oldObserver = new QueryObserver(client, {
    queryKey: oldKey,
    queryFn: ({ signal }) => readOldPage(signal),
  });
  const unsubscribeOld = oldObserver.subscribe(() => {});
  let routed = false;
  const cache = testRealtimeCache(client, {
    revalidate: async () => {
      routed = true;
    },
  });
  const ready = cache.receive({ version: 1, type: "ready" });
  const currentObserver = new QueryObserver(client, {
    queryKey: currentKey,
    queryFn: async () => ["current page"],
  });
  const unsubscribeCurrent = currentObserver.subscribe(() => {});
  unsubscribeOld();
  try {
    await ready;
    await client.query({ queryKey: currentKey, queryFn: async () => ["current page"] });
    expect(routed).toBe(true);
    expect(client.getQueryData(currentKey)).toEqual(["current page"]);
    expect(client.getQueryData(oldKey)).toBeUndefined();
  } finally {
    oldPage.resolve([]);
    cache.dispose();
    unsubscribeCurrent();
    client.clear();
  }
});

test("ready waits for the reads the replay covers without repeating them, and reads older ones again", async () => {
  const client = new QueryClient();
  let time = 50;
  const health: string[] = [];
  const cache = testRealtimeCache(client, {
    now: () => time,
    onHealth: (value) => health.push(value),
  });
  const loading = Promise.withResolvers<string[]>();
  const reads = { loading: 0, loaded: 0, earlier: 0 };
  const readLoading = () => {
    reads.loading++;
    return loading.promise;
  };
  const read = async (name: "loaded" | "earlier") => {
    reads[name]++;
    return [`read ${reads[name]}`];
  };
  const observe = (name: string, queryFn: () => Promise<string[]>) =>
    new QueryObserver(client, {
      queryKey: queryKeys.project("org", name),
      staleTime: Infinity,
      queryFn,
    }).subscribe(() => {});
  const unsubscribe = [observe("earlier", () => read("earlier"))];
  try {
    await advanceTimersAsync(0);
    time = 150;
    unsubscribe.push(
      observe("loaded", () => read("loaded")),
      observe("loading", readLoading),
    );
    await advanceTimersAsync(0);
    time = 200;
    const ready = cache.receive(coveredReady({ coveredMs: 100 }));
    await advanceTimersAsync(0);
    expect(health).toEqual(["syncing"]);
    loading.resolve(["first read"]);
    await ready;
    expect(health).toEqual(["syncing", "fresh"]);
    expect(reads).toEqual({ loading: 1, loaded: 1, earlier: 2 });
    expect(client.getQueryData(queryKeys.project("org", "loading"))).toEqual(["first read"]);
    expect(client.getQueryData(queryKeys.project("org", "earlier"))).toEqual(["read 2"]);
  } finally {
    loading.resolve([]);
    cache.dispose();
    for (const stop of unsubscribe) stop();
    client.clear();
  }
});

for (const trigger of ["tasks", "messaging"] as const) {
  test(`${trigger} preserves an in-flight initial snapshot then refreshes it`, async () => {
    const client = new QueryClient();
    const key =
      trigger === "messaging"
        ? queryKeys.messages("org", "conversation")
        : queryKeys.projects("org");
    const initial = Promise.withResolvers<string[]>();
    let reads = 0;
    let aborted = false;
    const read = (signal: AbortSignal) => {
      reads++;
      if (reads === 1) {
        signal.addEventListener("abort", () => {
          aborted = true;
        });
        return initial.promise;
      }
      return Promise.resolve(["current project"]);
    };
    const observer = new QueryObserver(client, {
      queryKey: key,
      retry: false,
      queryFn: ({ signal }) => read(signal),
    });
    const unsubscribe = observer.subscribe(() => {});
    const cache = testRealtimeCache(client, {
      batchMs: 5,
    });
    try {
      expect(reads).toBe(1);
      const received = cache.receive({
        version: 1,
        type: "change",
        domain: trigger,
        organizationId: "org",
        id: crypto.randomUUID(),
      });
      await advanceTimersAsync(25);
      initial.resolve(["obsolete project"]);
      await received;
      await advanceTimersAsync(0);
      expect(reads).toBe(2);
      expect(aborted).toBe(false);
      expect(client.getQueryData(key)).toEqual(["current project"]);
      expect(observer.getCurrentResult().status).toBe("success");
      expect(observer.getCurrentResult().fetchStatus).toBe("idle");
    } finally {
      initial.resolve(["obsolete project"]);
      cache.dispose();
      unsubscribe();
      client.clear();
    }
  });
}

for (const domain of ["messaging", "context"] as const) {
  test(`${domain === "messaging" ? "new-message" : domain} leaves an in-flight search snapshot loaded and stale without a second read`, async () => {
    const client = new QueryClient();
    const key = [...queryKeys.context("org"), "search", "term"];
    const initial = Promise.withResolvers<string[]>();
    let reads = 0;
    const read = () => {
      reads++;
      return initial.promise;
    };
    const observer = new QueryObserver(client, {
      queryKey: key,
      staleTime: Infinity,
      queryFn: () => read(),
    });
    const unsubscribe = observer.subscribe(() => {});
    const cache = testRealtimeCache(client, {
      batchMs: 5,
    });
    try {
      const received = cache.receive({
        version: 1,
        type: "change",
        domain,
        scope: domain === "messaging" ? "messages" : undefined,
        organizationId: "org",
        id: crypto.randomUUID(),
      });
      await advanceTimersAsync(25);
      initial.resolve(["retained result"]);
      await received;
      await advanceTimersAsync(0);
      expect(reads).toBe(1);
      expect(client.getQueryData(key)).toEqual(["retained result"]);
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(observer.getCurrentResult().fetchStatus).toBe("idle");
    } finally {
      initial.resolve([]);
      cache.dispose();
      unsubscribe();
      client.clear();
    }
  });
}

test("refresh retains loaded content until the replacement request completes", async () => {
  const client = new QueryClient();
  const key = queryKeys.projects("org");
  const replacement = Promise.withResolvers<string[]>();
  const queryFn = () => replacement.promise;
  const observer = new QueryObserver(client, {
    queryKey: key,
    initialData: ["loaded project"],
    staleTime: Infinity,
    queryFn,
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
  });
  try {
    await cache.receive({
      version: 1,
      type: "change",
      domain: "tasks",
      organizationId: "org",
      id: crypto.randomUUID(),
    });
    await advanceTimersAsync(25);
    expect(client.getQueryData(key)).toEqual(["loaded project"]);
    expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
    replacement.resolve(["current project"]);
    await advanceTimersAsync(0);
    expect(client.getQueryData(key)).toEqual(["current project"]);
    expect(observer.getCurrentResult().fetchStatus).toBe("idle");
  } finally {
    replacement.resolve([]);
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("disposed generation cancels private work and cannot restart it or revalidate its old route", async () => {
  const client = new QueryClient();
  const initial = Promise.withResolvers<string[]>();
  let reads = 0;
  let routed = false;
  const read = (signal: AbortSignal) => {
    signal.throwIfAborted();
    reads++;
    return initial.promise;
  };
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.projects("org"),
    queryFn: ({ signal }) => read(signal),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    revalidate: async () => {
      routed = true;
    },
  });
  try {
    const resync = cache.receive(coveredReady());
    cache.dispose();
    initial.resolve(["obsolete project"]);
    await resync;
    expect(reads).toBe(1);
    expect(client.getQueryData(queryKeys.projects("org"))).toBeUndefined();
    expect(routed).toBe(false);
  } finally {
    initial.resolve([]);
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("a plain thread reply refreshes related discussion counts without references", async () => {
  const client = new QueryClient();
  const key = queryKeys.related("org", "task");
  let reads = 0;
  const read = async () => {
    reads++;
    return [{ conversationId: "conversation", replyCount: 1 }];
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    initialData: [{ conversationId: "conversation", replyCount: 0 }],
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
  });
  try {
    await cache.receive({
      version: 1,
      type: "change",
      domain: "messaging",
      organizationId: "org",
      conversationId: "conversation",
      scope: "messages",
      threadId: "root",
      messageId: "reply",
      id: crypto.randomUUID(),
    });
    await advanceTimersAsync(25);
    expect(reads).toBe(1);
    expect(client.getQueryData(key)).toEqual([{ conversationId: "conversation", replyCount: 1 }]);
  } finally {
    cache.dispose();
    unsubscribe();
    client.clear();
  }
});

test("ready keeps harness reads that have not failed and retries failed ones", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reads = { loaded: 0, failed: 0 };
  const loadedKey = queryKeys.harnessStatus("user", "org");
  const failedKey = queryKeys.harnessModels("user", "org", "codex");
  const readLoaded = async () => {
    reads.loaded++;
    return ["codex"];
  };
  const readFailed = async () => {
    reads.failed++;
    if (reads.failed === 1) throw new Error("Bridge unavailable");
    return ["model"];
  };
  const loaded = new QueryObserver(client, { queryKey: loadedKey, queryFn: () => readLoaded() });
  const failed = new QueryObserver(client, { queryKey: failedKey, queryFn: () => readFailed() });
  const unsubscribe = [loaded.subscribe(() => {}), failed.subscribe(() => {})];
  const cache = testRealtimeCache(client);
  try {
    await advanceTimersAsync(0);
    await cache.receive({ version: 1, type: "ready" });
    expect(reads).toEqual({ loaded: 1, failed: 2 });
    expect(client.getQueryData(failedKey)).toEqual(["model"]);
  } finally {
    cache.dispose();
    for (const stop of unsubscribe) stop();
    client.clear();
  }
});
