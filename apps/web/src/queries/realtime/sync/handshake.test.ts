import type { RealtimeEvent, RealtimeReplay } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { testRealtimeCache } from "../test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const key = queryKeys.projects("org");

/** A page whose clock the test moves, with one observed query whose reads it counts. */
function page(read: (count: number) => Promise<string[]> = async (count) => [`read ${count}`]) {
  let time = 100;
  const client = new QueryClient();
  let reads = 0;
  const health: string[] = [];
  const cache = testRealtimeCache(client, {
    now: () => time,
    onHealth: (value) => health.push(value),
  });
  const readNext = () => read(++reads);
  const stop = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    queryFn: () => readNext(),
  }).subscribe(() => {});
  return {
    client,
    cache,
    health,
    get reads() {
      return reads;
    },
    at(value: number) {
      time = value;
    },
    dispose() {
      cache.dispose();
      stop();
      client.clear();
    },
  };
}

function ready(replay?: RealtimeReplay): RealtimeEvent {
  return replay ? { version: 1, type: "ready", replay } : { version: 1, type: "ready" };
}

const tasksChange = (ageMs: number, organizationId = "org") => ({
  version: 1 as const,
  type: "change" as const,
  id: crypto.randomUUID(),
  organizationId,
  domain: "tasks" as const,
  ageMs,
});

test("(a) without replay, a read that finished before ready is read again", async () => {
  const p = page();
  try {
    await advanceTimersAsync(0);
    p.at(200);
    await p.cache.receive(ready());
    expect(p.reads).toBe(2);
  } finally {
    p.dispose();
  }
});

test("(a) with replay, a read that finished before ready is read again only for a change that arrived after it started", async () => {
  for (const [ageMs, reads] of [
    [150, 1],
    [50, 2],
  ] as const) {
    const p = page();
    try {
      await advanceTimersAsync(0);
      p.at(200);
      // The read started at 100; ready arrives at 200, so the change arrived at 200 - ageMs.
      await p.cache.receive(ready({ coveredMs: 1_000, changes: [tasksChange(ageMs)] }));
      expect(p.reads).toBe(reads);
    } finally {
      p.dispose();
    }
  }
});

test("(a) with replay, a read older than what the server covers is read again", async () => {
  const p = page();
  try {
    await advanceTimersAsync(0);
    p.at(200);
    await p.cache.receive(ready({ coveredMs: 50, changes: [] }));
    expect(p.reads).toBe(2);
  } finally {
    p.dispose();
  }
});

test("a read that started before the cache existed counts from the page's start", async () => {
  for (const [coveredMs, reads] of [
    [200, 1],
    [199, 2],
  ] as const) {
    const client = new QueryClient();
    let count = 0;
    const read = async () => [`read ${++count}`];
    const stop = new QueryObserver(client, {
      queryKey: key,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
    const cache = testRealtimeCache(client, { now: () => 200 });
    try {
      await advanceTimersAsync(0);
      await cache.receive(ready({ coveredMs, changes: [] }));
      expect(count).toBe(reads);
    } finally {
      cache.dispose();
      stop();
      client.clear();
    }
  }
});

test("(a) with replay, changes for other queries or another workspace read nothing again", async () => {
  const p = page();
  try {
    await advanceTimersAsync(0);
    p.at(200);
    const unrelated = { ...tasksChange(10), domain: "meetings" as const };
    await p.cache.receive(
      ready({ coveredMs: 1_000, changes: [unrelated, tasksChange(10, "other")] }),
    );
    expect(p.reads).toBe(1);
  } finally {
    p.dispose();
  }
});

for (const replay of [undefined, { coveredMs: 1_000, changes: [tasksChange(10)] }]) {
  test(`(b) ${replay ? "with" : "without"} replay, a read that started after ready is not read again`, async () => {
    const client = new QueryClient();
    let time = 100;
    const cache = testRealtimeCache(client, { now: () => time });
    let reads = 0;
    const read = async () => [`read ${++reads}`];
    try {
      const synced = cache.receive(ready(replay));
      time = 300;
      const stop = new QueryObserver(client, {
        queryKey: key,
        staleTime: Infinity,
        queryFn: () => read(),
      }).subscribe(() => {});
      await synced;
      await advanceTimersAsync(0);
      expect(reads).toBe(1);
      stop();
    } finally {
      cache.dispose();
      client.clear();
    }
  });
}

for (const replay of [undefined, { coveredMs: 1_000, changes: [tasksChange(50)] }]) {
  test(`(c) ${replay ? "with a change that arrived during it" : "without replay"}, a read in flight across ready is read again once it settles`, async () => {
    const first = Promise.withResolvers<string[]>();
    const p = page((count) => (count === 1 ? first.promise : Promise.resolve(["after ready"])));
    try {
      p.at(200);
      const synced = p.cache.receive(ready(replay));
      await advanceTimersAsync(0);
      first.resolve(["before ready"]);
      await synced;
      expect(p.reads).toBe(2);
      expect(p.client.getQueryData(key)).toEqual(["after ready"]);
    } finally {
      first.resolve([]);
      p.dispose();
    }
  });
}

test("(c) with replay and no change since it started, a read in flight across ready is not repeated", async () => {
  const first = Promise.withResolvers<string[]>();
  const p = page(() => first.promise);
  try {
    p.at(200);
    const synced = p.cache.receive(ready({ coveredMs: 1_000, changes: [tasksChange(150)] }));
    await advanceTimersAsync(0);
    first.resolve(["before ready"]);
    await synced;
    expect(p.reads).toBe(1);
    expect(p.client.getQueryData(key)).toEqual(["before ready"]);
  } finally {
    first.resolve([]);
    p.dispose();
  }
});

test("(d) a change the server held until ready refreshes the affected query exactly once", async () => {
  const p = page();
  try {
    await advanceTimersAsync(0);
    p.at(200);
    const change = tasksChange(20);
    await p.cache.receive(ready({ coveredMs: 1_000, changes: [change, tasksChange(10)] }));
    // A live copy of a replayed change is not applied again.
    const { ageMs: _age, ...live } = change;
    await p.cache.receive(live);
    await advanceTimersAsync(100);
    expect(p.reads).toBe(2);
  } finally {
    p.dispose();
  }
});

test("(e) a reconnect reads everything again, even with a replay", async () => {
  const p = page();
  try {
    await advanceTimersAsync(0);
    p.at(200);
    await p.cache.receive(ready({ coveredMs: 1_000, changes: [] }));
    expect(p.reads).toBe(1);
    p.at(5_000);
    await p.cache.receive(ready({ coveredMs: 10_000, changes: [] }));
    expect(p.reads).toBe(2);
  } finally {
    p.dispose();
  }
});

for (const replay of [undefined, { coveredMs: 1_000, changes: [] }]) {
  test(`(f) ${replay ? "with" : "without"} replay, health goes syncing, then fresh, then stale on revocation and syncing again`, async () => {
    const p = page();
    try {
      await advanceTimersAsync(0);
      const synced = p.cache.receive(ready(replay));
      expect(p.health).toEqual(["syncing"]);
      await synced;
      expect(p.health).toEqual(["syncing", "fresh"]);
      await p.cache.forbidden();
      await p.cache.receive(ready(replay));
      expect(p.health).toEqual(["syncing", "fresh", "stale", "syncing", "fresh"]);
    } finally {
      p.dispose();
    }
  });
}

test("a replayed access change that a private read may have missed rechecks access first", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let time = 100;
  let routes = 0;
  let reads = 0;
  const read = async () => [`read ${++reads}`];
  const stop = new QueryObserver(client, {
    queryKey: queryKeys.messages("org", "private"),
    staleTime: Infinity,
    queryFn: () => read(),
  }).subscribe(() => {});
  const cache = testRealtimeCache(client, {
    now: () => time,
    revalidate: async (refreshSession) => {
      if (refreshSession) routes++;
    },
  });
  try {
    await advanceTimersAsync(0);
    time = 200;
    const access = { ...tasksChange(50), domain: "access" as const };
    await cache.receive(ready({ coveredMs: 1_000, changes: [access] }));
    expect(reads).toBe(2);
    expect(routes).toBeGreaterThan(0);
  } finally {
    cache.dispose();
    stop();
    client.clear();
  }
});
