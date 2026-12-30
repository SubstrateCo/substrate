import { defaultPresencePreferences, type PresenceActivity } from "@substrate/contracts/presence";
import type { StoredPresencePreferences } from "@substrate/database/trusted";

import { environment } from "../../../environment";
import { presenceDeadlineMs } from "./lease-script";
import { createPresenceStore, presencePublication } from "./store";
import { RedisClient } from "bun";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { z } from "zod";

const close: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of close.splice(0)) await cleanup();
});

async function fixture() {
  const topic = `${environment.realtimeChannel}:presence-test:${crypto.randomUUID()}`;
  const store = createPresenceStore({ topic });
  const client = new RedisClient(environment.valkeyURL);
  await client.connect();
  const person = { actorId: crypto.randomUUID(), organizationId: "org", userId: "user" };
  const prefix = `${topic}:`;
  const key = `${prefix}person:${person.userId}`;
  const preference: StoredPresencePreferences = {
    preferences: { ...defaultPresencePreferences },
    revision: 1,
    checkedAt: Date.now(),
  };
  close.push(async () => {
    const keys = await client.send("KEYS", [`${prefix}*`]);
    if (Array.isArray(keys) && keys.length) await client.send("DEL", keys.map(String));
    store.close();
    client.close();
  });
  const mutate = (
    operation: Parameters<typeof store.mutate>[1],
    id = "",
    sequence = 0,
    activity: PresenceActivity = "away",
    p = preference,
  ) => store.mutate(person, operation, id, sequence, activity, p);
  return { topic, store, client, person, preference, prefix, key, mutate };
}

test("only an active desktop lease gives the recipient time to read before mobile delivery", async () => {
  const f = await fixture();
  const active = () => f.store.desktopActive(f.person.userId);
  await f.mutate("open", "browser", 1, "active");
  expect(await active()).toBe(false);
  await f.mutate("open", "desktop:one", 1, "active");
  expect(await active()).toBe(true);
  await f.mutate("renew", "desktop:one", 2, "away");
  expect(await active()).toBe(false);
  await f.mutate("renew", "desktop:one", 3, "active");
  await f.mutate("close", "desktop:one", 4);
  expect(await active()).toBe(false);
});

test("a lost desktop keeps visible presence until reconnect activity, without delaying pushes", async () => {
  const f = await fixture();
  await f.mutate("open", "desktop:one", 1, "active");
  expect(await f.mutate("disconnect", "desktop:one", 2)).toBe("active");
  expect(await f.store.desktopActive(f.person.userId)).toBe(false);
  await rejects(f.mutate("renew", "desktop:one", 3, "active"), /lease expired/);
  expect(await f.mutate("read")).toBe("active");
  expect(await f.mutate("open", "two", 1)).toBe("active");
  expect(await f.mutate("renew", "two", 2, "active")).toBe("active");
  expect(await f.mutate("disconnect", "two", 3)).toBe("active");
  expect(await f.mutate("open", "three", 1)).toBe("active");
  expect(await f.mutate("renew", "three", 2, "away")).toBe("away");
  expect(await f.mutate("close", "three", 3)).toBe("offline");
});

test("a lost last connection expires at the five-second sweep deadline", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  expect(await f.mutate("disconnect", "one", 2)).toBe("active");
  const remaining = (await f.store.sweep())! - Date.now();
  expect(remaining).toBeGreaterThan(4000);
  expect(remaining).toBeLessThanOrEqual(5100);
  await f.client.send("HSET", [f.key, "graceUntil", "1"]);
  await f.client.send("ZADD", [`${f.prefix}due`, "1", f.person.userId]);
  expect(await f.store.sweep()).toBeUndefined();
  expect(await f.mutate("read")).toBe("offline");
});

test("manual offline overrides the remaining reconnect grace immediately", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  await f.mutate("disconnect", "one", 2);
  expect(
    await f.mutate("read", "", 0, "away", {
      ...f.preference,
      revision: 2,
      preferences: { ...defaultPresencePreferences, mode: "offline" },
    }),
  ).toBe("offline");
});

test("presence leases aggregate active first, fence out-of-order messages and close only their own connection", async () => {
  const f = await fixture();
  expect(await f.mutate("open", "one", 1, "active")).toBe("active");
  expect(await f.mutate("open", "two", 1, "away")).toBe("active");
  expect(await f.mutate("renew", "one", 3, "away")).toBe("away");
  await rejects(f.mutate("renew", "one", 2, "active"), /lease expired/);
  expect(await f.mutate("close", "one", 4)).toBe("away");
  await rejects(f.mutate("renew", "one", 5, "active"), /lease expired/);
  expect(await f.mutate("renew", "two", 2, "active")).toBe("active");
  expect(await f.mutate("close", "one", 3)).toBe("active");
  expect(await f.mutate("close", "two", 3)).toBe("offline");
});

test("presence availability is global across workspace actors and stale reads cannot undo global offline", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  const otherActor = { ...f.person, actorId: crypto.randomUUID(), organizationId: "other-org" };
  expect(await f.store.mutate(otherActor, "read", "", 0, "away", f.preference)).toBe("active");
  const offline = {
    preferences: { ...defaultPresencePreferences, mode: "offline" as const },
    revision: 4,
    checkedAt: Date.now(),
  };
  expect(await f.store.mutate(otherActor, "read", "", 0, "away", offline)).toBe("offline");
  expect(await f.mutate("renew", "one", 2, "active")).toBe("offline");
  expect(await f.mutate("open", "two", 1, "active")).toBe("offline");
});

for (const previouslyConnected of [false, true])
  test(`presence keeps the offline revision fence with no leases after ${previouslyConnected ? "last close" : "a preference update"}`, async () => {
    const f = await fixture();
    if (previouslyConnected) await f.mutate("open", "old", 1, "active");
    const offline = {
      preferences: { ...defaultPresencePreferences, mode: "offline" as const },
      revision: 4,
      checkedAt: Date.now(),
    };
    await f.mutate("read", "", 0, "away", offline);
    if (previouslyConnected) await f.mutate("close", "old", 2, "away", offline);
    expect(await f.client.send("ZSCORE", [`${f.prefix}due`, f.person.userId])).toBeNull();
    expect(Number(await f.client.send("PTTL", [f.key]))).toBeGreaterThan(0);
    expect(await f.mutate("open", "delayed", 1, "active")).toBe("offline");
    expect(Number(await f.client.send("PTTL", [f.key]))).toBe(-1);
    expect(await f.mutate("renew", "delayed", 2, "active")).toBe("offline");
  });

test("presence crash expiration is swept without keyspace notifications and a lost lease cannot be resurrected by renewal", async () => {
  const f = await fixture();
  await f.mutate("open", "crashed", 1, "active");
  const expired = JSON.stringify([1, "active", 1]);
  await f.client.send("HSET", [f.key, "c:crashed", expired]);
  await f.client.send("DEL", [`${f.prefix}connection:crashed`]);
  await f.client.send("ZADD", [`${f.prefix}due`, "1", f.person.userId]);
  await f.store.sweep();
  expect(await f.client.send("HGET", [f.key, "c:crashed"])).toBeNull();
  expect(await f.client.send("HGET", [f.key, "state"])).toBeNull();
  expect(await f.client.send("ZSCORE", [`${f.prefix}due`, f.person.userId])).toBeNull();
  expect(await f.mutate("read")).toBe("offline");
  await rejects(f.mutate("renew", "crashed", 2, "active"), /lease expired/);
});

test("presence finite away expires by server time without a client activity update", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  const away = {
    preferences: {
      ...defaultPresencePreferences,
      mode: "away" as const,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    revision: 2,
    checkedAt: Date.now(),
  };
  expect(await f.mutate("read", "", 0, "away", away)).toBe("away");
  await f.client.send("HSET", [
    f.key,
    "preference",
    JSON.stringify({
      ...away.preferences,
      revision: 2,
      checkedAt: Date.now(),
      expiresAt: 1,
    }),
  ]);
  expect(await f.store.mutate(f.person, "read")).toBe("active");
});

test("presence renewal before the sweep retains raw away expiration and privately notifies the owner", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  const subscriber = new RedisClient(environment.valkeyURL);
  await subscriber.connect();
  const received: unknown[] = [];
  const finished = Promise.withResolvers<void>();
  const channel = `${f.topic}:preferences:${f.person.userId}`;
  await subscriber.subscribe(channel, (message) => {
    if (message === "barrier") {
      finished.resolve();
      return;
    }
    received.push(presencePublication.parse(JSON.parse(message)));
  });
  try {
    const expired = {
      preferences: {
        ...defaultPresencePreferences,
        mode: "away" as const,
        expiresAt: new Date(1).toISOString(),
      },
      revision: 2,
      checkedAt: Date.now(),
    };
    expect(await f.mutate("renew", "one", 2, "active", expired)).toBe("active");
    await f.mutate("renew", "one", 3, "active");
    await f.client.publish(channel, "barrier");
    await finished.promise;
    expect(received).toEqual([
      { type: "preferences", userId: f.person.userId, organizationId: null },
    ]);
  } finally {
    subscriber.close();
  }
});

test("presence a missing connection fence rejects renewal and a fresh connection restores availability", async () => {
  const f = await fixture();
  await f.mutate("open", "lost", 1, "active");
  await f.client.send("DEL", [`${f.prefix}connection:lost`]);
  await rejects(f.mutate("renew", "lost", 2, "active"), /lease expired/);
  await f.mutate("close", "lost", 3);
  expect(await f.mutate("read")).toBe("offline");
  expect(await f.mutate("open", "fresh", 1, "active")).toBe("active");
});

test("presence stale SQL preferences become offline at the hard deadline despite healthy cached renewals", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  const checkedAt = Date.now() - presenceDeadlineMs - 1;
  await f.client.send("HSET", [
    f.key,
    "preference",
    JSON.stringify({
      mode: "automatic",
      revision: 1,
      expiresAt: 0,
      checkedAt,
    }),
  ]);
  await f.client.send("ZADD", [`${f.prefix}due`, "1", f.person.userId]);
  await f.store.sweep();
  expect(await f.client.send("HGET", [f.key, "state"])).toBe("offline");
  expect(
    Number(await f.client.send("ZSCORE", [`${f.prefix}due`, f.person.userId])),
  ).toBeGreaterThan(Date.now());
  expect(await f.store.mutate(f.person, "renew", "one", 2, "active")).toBe("offline");
  const stored = z
    .object({ checkedAt: z.number() })
    .parse(JSON.parse(String(await f.client.send("HGET", [f.key, "preference"]))));
  expect(stored.checkedAt).toBe(checkedAt);
  expect(await f.mutate("read")).toBe("active");
});

test("presence publishes only aggregate transitions and never activity timestamps or preference data", async () => {
  const f = await fixture();
  const subscriber = new RedisClient(environment.valkeyURL);
  await subscriber.connect();
  const received: unknown[] = [];
  const finished = Promise.withResolvers<void>();
  const channel = `${f.topic}:state:${f.person.userId}`;
  await subscriber.subscribe(channel, (message) => {
    if (message === "barrier") {
      finished.resolve();
      return;
    }
    received.push(presencePublication.parse(JSON.parse(message)));
  });
  try {
    await f.mutate("open", "one", 1, "active");
    await f.mutate("renew", "one", 2, "active");
    await f.mutate("open", "two", 1, "away");
    await f.mutate("close", "two", 2);
    await f.mutate("close", "one", 3);
    await f.client.publish(channel, "barrier");
    await finished.promise;
    expect(received).toEqual([
      { type: "state", userId: f.person.userId, state: "active" },
      { type: "state", userId: f.person.userId, state: "offline" },
    ]);
  } finally {
    subscriber.close();
  }
});

test("time spent sweeping does not postpone the next lease deadline", async () => {
  const f = await fixture();
  await f.mutate("open", "one", 1, "active");
  const start = Date.now();
  const sweep = f.store.sweep();
  try {
    setSystemTime(start + 10_000);
    expect(await sweep).toBeLessThanOrEqual(start + 76_000);
  } finally {
    setSystemTime();
  }
});

test("a sweep returns when the next presence deadline is due, and nothing when nobody is due", async () => {
  const f = await fixture();
  expect(await f.store.sweep()).toBeUndefined();
  const before = Date.now();
  await f.mutate("open", "one", 1, "active");
  const next = await f.store.sweep();
  expect(next).toBeGreaterThanOrEqual(before + 74_000);
  expect(next).toBeLessThanOrEqual(Date.now() + 76_000);
});

test("a sweep handles at most 512 due people and schedules the remainder without a backstop delay", async () => {
  const f = await fixture();
  await f.client.send("ZADD", [
    `${f.prefix}due`,
    ...Array.from({ length: 513 }, (_, index) => ["1", `user-${index}`]).flat(),
  ]);
  const before = Date.now();
  const next = await f.store.sweep();
  expect(next).toBeGreaterThanOrEqual(before);
  expect(next).toBeLessThanOrEqual(Date.now());
  expect(Number(await f.client.send("ZCARD", [`${f.prefix}due`]))).toBe(1);
  expect(await f.store.sweep()).toBeUndefined();
  expect(Number(await f.client.send("ZCARD", [`${f.prefix}due`]))).toBe(0);
});
