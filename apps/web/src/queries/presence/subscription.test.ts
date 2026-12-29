import type { PresenceState } from "@substrate/contracts/presence";

import { QueryClient, QueryObserver, skipToken } from "@tanstack/react-query";

import {
  createPresenceSubscription,
  selectActorPresence,
  type PresenceSnapshot,
} from "./subscription";
import { queryKeys } from "@/queries/keys";
import { createRealtimeCache } from "@/queries/realtime/cache";
import { expect, jest, test } from "bun:test";

function fixture(organizationId = "workspace") {
  const queryClient = new QueryClient();
  const pending: (() => void)[] = [];
  const requests: string[][] = [];
  const subscription = createPresenceSubscription({
    queryClient,
    organizationId,
    schedule: (callback) => pending.push(callback),
  });
  subscription.attach({
    watchPresence: async ({ actorIds }) => {
      requests.push(actorIds);
    },
  });
  return {
    queryClient,
    subscription,
    requests,
    flush() {
      while (pending.length) pending.shift()!();
    },
    read() {
      return queryClient.getQueryData<Record<string, PresenceState>>(
        queryKeys.presenceSnapshot(organizationId),
      );
    },
  };
}

test("hiding releases 100 watches and late presence events cause no writes; resume watches current actors", () => {
  const f = fixture();
  const remove = f.subscription.register(Array.from({ length: 100 }, (_, i) => `actor-${i}`));
  f.subscription.receive({ type: "ready", version: 1 });
  expect(f.requests[0]).toHaveLength(100);
  f.subscription.setHidden(true);
  let writes = 0;
  const unsubscribe = f.queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "updated") writes++;
  });
  for (let i = 0; i < 100; i++) {
    f.subscription.receive({
      type: "presence",
      version: 1,
      organizationId: "workspace",
      entries: [[`actor-${i}`, "active"]],
    });
  }
  unsubscribe();
  expect(writes).toBe(0);
  remove();
  f.subscription.register(["new"]);
  f.flush();
  expect(f.requests.slice(1)).toEqual([[]]);
  f.subscription.setHidden(false);
  expect(f.requests.slice(2)).toEqual([["new"]]);
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["new", "away"]],
  });
  expect(f.read()).toEqual({ new: "away" });
  f.queryClient.clear();
});

test("a hidden startup and reconnect wait until show to subscribe", () => {
  const f = fixture();
  f.subscription.setHidden(true);
  f.subscription.register(["alice"]);
  f.subscription.receive({ type: "ready", version: 1 });
  f.subscription.receive({ type: "status", status: "disconnected" });
  f.subscription.receive({ type: "ready", version: 1 });
  f.subscription.refresh();
  f.flush();
  expect(f.requests).toEqual([]);
  f.subscription.setHidden(false);
  expect(f.requests).toEqual([["alice"]]);
  f.queryClient.clear();
});

test("mounted surfaces batch one sorted replacement union and keep shared actors until the last surface leaves", () => {
  const f = fixture();
  const removeList = f.subscription.register(["bob", "alice", "bob"]);
  const removeHeader = f.subscription.register(["bob", "carol"]);
  f.flush();
  expect(f.requests).toEqual([]);
  f.subscription.receive({ type: "ready", version: 1 });
  expect(f.requests).toEqual([["alice", "bob", "carol"]]);
  removeList();
  f.flush();
  expect(f.requests.at(-1)).toEqual(["bob", "carol"]);
  const removeDuplicate = f.subscription.register(["carol", "bob"]);
  f.flush();
  expect(f.requests).toHaveLength(2);
  removeHeader();
  f.flush();
  expect(f.requests).toHaveLength(2);
  removeDuplicate();
  f.flush();
  expect(f.requests.at(-1)).toEqual([]);
  f.queryClient.clear();
});

test("switching channel watches preserves shared presence and clears actors that leave", () => {
  const f = fixture();
  f.subscription.register(["viewer"], "self");
  const leaveChannel = f.subscription.register(["alice", "bob"], "foreground");
  f.subscription.receive({ type: "ready", version: 1 });
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [
      ["viewer", "active"],
      ["alice", "away"],
      ["bob", "active"],
    ],
  });
  leaveChannel();
  f.subscription.register(["alice", "carol"], "foreground");
  f.flush();
  expect(f.requests.at(-1)).toEqual(["alice", "carol", "viewer"]);
  expect(f.read()).toEqual({ viewer: "active", alice: "away" });
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [
      ["viewer", "active"],
      ["alice", "away"],
      ["carol", "active"],
    ],
  });
  expect(f.read()).toEqual({ viewer: "active", alice: "away", carol: "active" });
  f.queryClient.clear();
});

test("presence consumers see only their actors and stay unchanged when other actors update", () => {
  const f = fixture();
  f.subscription.register(["viewer", "alice"]);
  f.subscription.receive({ type: "ready", version: 1 });
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [
      ["viewer", "active"],
      ["alice", "away"],
    ],
  });
  const observer = new QueryObserver(f.queryClient, {
    queryKey: queryKeys.presenceSnapshot("workspace"),
    queryFn: skipToken,
    select: (snapshot: PresenceSnapshot) => selectActorPresence(snapshot, ["viewer"]),
    notifyOnChangeProps: ["data"],
  });
  const updates: PresenceSnapshot[] = [];
  const unsubscribe = observer.subscribe(({ data }) => {
    if (data) updates.push(data);
  });
  try {
    const initial = observer.getCurrentResult().data;
    expect(initial).toEqual({ viewer: "active" });
    f.subscription.receive({
      type: "presence",
      version: 1,
      organizationId: "workspace",
      entries: [["alice", "active"]],
    });
    expect(observer.getCurrentResult().data).toBe(initial);
    expect(updates).toEqual([]);
    f.subscription.receive({
      type: "presence",
      version: 1,
      organizationId: "workspace",
      entries: [["viewer", "away"]],
    });
    expect(updates).toEqual([{ viewer: "away" }]);
    f.subscription.receive({ type: "status", status: "forbidden" });
    expect(observer.getCurrentResult().data).toEqual({});
    expect(updates.at(-1)).toEqual({});
  } finally {
    unsubscribe();
    f.queryClient.clear();
  }
});

test("100 identical visible updates write only the initial presence state", () => {
  const f = fixture();
  f.subscription.register(["alice"]);
  f.subscription.receive({ type: "ready", version: 1 });
  let writes = 0;
  const unsubscribe = f.queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "updated") writes++;
  });
  for (let i = 0; i < 100; i++) {
    f.subscription.receive({
      type: "presence",
      version: 1,
      organizationId: "workspace",
      entries: [["alice", "active"]],
    });
  }
  expect(f.read()).toEqual({ alice: "active" });
  expect(writes).toBe(1);
  unsubscribe();
  f.queryClient.clear();
});

test("the watch limit leaves excess actors unknown and reserves a slot for the displayed own actor", () => {
  const f = fixture();
  f.subscription.register(
    Array.from({ length: 110 }, (_, i) => `actor-${String(i).padStart(3, "0")}`),
  );
  f.subscription.register(["viewer"], "self");
  f.flush();
  f.subscription.receive({ type: "ready", version: 1 });
  expect(f.requests[0]).toHaveLength(100);
  expect(f.requests[0]).toContain("viewer");
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [
      ["actor-109", "offline"],
      ["viewer", "active"],
    ],
  });
  expect(f.read()).toEqual({ viewer: "active" });
  f.queryClient.clear();
});

test("the active header and member list displace sidebar watches while the own actor keeps its slot", () => {
  const f = fixture();
  f.subscription.register(Array.from({ length: 110 }, (_, i) => `sidebar-${i}`));
  f.subscription.register(["zz-viewer"], "self");
  f.subscription.receive({ type: "ready", version: 1 });
  const closeHeader = f.subscription.register(["zz-dm-partner"], "foreground");
  const closeMembers = f.subscription.register(
    ["zz-channel-partner", "zz-dm-partner"],
    "foreground",
  );
  f.flush();
  const active = f.requests.at(-1);
  expect(active).toHaveLength(100);
  expect(active).toContain("zz-viewer");
  expect(active).toContain("zz-dm-partner");
  expect(active).toContain("zz-channel-partner");
  closeHeader();
  closeMembers();
  f.flush();
  const closed = f.requests.at(-1);
  expect(closed).not.toContain("zz-dm-partner");
  expect(closed).not.toContain("zz-channel-partner");
  expect(closed).toContain("zz-viewer");
  f.subscription.register(
    Array.from({ length: 110 }, (_, i) => `member-${i}`),
    "foreground",
  );
  f.flush();
  const crowded = f.requests.at(-1);
  expect(crowded).toHaveLength(100);
  expect(crowded).toContain("zz-viewer");
  expect(crowded?.some((id) => id.startsWith("sidebar-"))).toBe(false);
  f.queryClient.clear();
});

test("access rechecks reset a mounted snapshot observer, then force a fresh unchanged watch", async () => {
  const f = fixture();
  const key = queryKeys.presenceSnapshot("workspace");
  const observer = new QueryObserver<PresenceSnapshot>(f.queryClient, {
    queryKey: key,
    queryFn: skipToken,
  });
  const unsubscribe = observer.subscribe(() => {});
  const cache = createRealtimeCache({
    queryClient: f.queryClient,
    organizationId: "workspace",
    userId: "viewer",
    revalidate: async () => {},
  });
  const watches: { actorIds: string[]; refresh?: boolean }[] = [];
  f.subscription.attach({
    watchPresence: async (input) => {
      watches.push(input);
      if (input.refresh)
        f.subscription.receive({
          type: "presence",
          version: 1,
          organizationId: "workspace",
          entries: [["alice", "away"]],
        });
    },
  });
  try {
    f.subscription.register(["alice", "bob"]);
    f.flush();
    f.subscription.receive({ type: "ready", version: 1 });
    f.subscription.receive({
      type: "presence",
      version: 1,
      organizationId: "workspace",
      entries: [
        ["alice", "active"],
        ["bob", "active"],
      ],
    });
    expect(observer.getCurrentResult().data).toEqual({ alice: "active", bob: "active" });
    const event = {
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "workspace",
      domain: "access",
    } as const;
    f.subscription.receive(event);
    expect(observer.getCurrentResult().data).toEqual({});
    await cache.receive(event);
    expect(observer.getCurrentResult().data).toBeUndefined();
    f.subscription.refresh();
    expect(watches).toEqual([
      { actorIds: ["alice", "bob"] },
      { actorIds: ["alice", "bob"], refresh: true },
    ]);
    expect(observer.getCurrentResult().data).toEqual({ alice: "away" });
    expect(observer.getCurrentResult().data?.bob).toBeUndefined();
    f.subscription.register(["bob", "alice"]);
    f.flush();
    expect(watches).toHaveLength(2);
  } finally {
    unsubscribe();
    cache.dispose();
    f.subscription.dispose();
    f.queryClient.clear();
  }
});

test("retries cannot extend the five-second presence grace period", () => {
  jest.useFakeTimers();
  const f = fixture();
  try {
    f.subscription.register(["alice"]);
    f.subscription.receive({ type: "ready", version: 1 });
    f.subscription.receive({
      type: "presence",
      version: 1,
      organizationId: "workspace",
      entries: [["alice", "away"]],
    });
    f.subscription.receive({ type: "status", status: "disconnected" });
    jest.advanceTimersByTime(4999);
    f.subscription.receive({ type: "status", status: "connecting" });
    expect(f.read()).toEqual({ alice: "away" });
    jest.advanceTimersByTime(1);
    expect(f.read()).toEqual({});
  } finally {
    f.subscription.dispose();
    f.queryClient.clear();
    jest.useRealTimers();
  }
});

test("a short reconnect keeps presence through workspace resync until the new snapshot replaces it", async () => {
  const f = fixture();
  const cache = createRealtimeCache({
    queryClient: f.queryClient,
    organizationId: "workspace",
    userId: "viewer",
    revalidate: async () => {},
  });
  const ready = { type: "ready", version: 1 } as const;
  f.subscription.register(["alice", "bob"]);
  f.flush();
  f.subscription.receive(ready);
  await cache.receive(ready);
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["alice", "active"]],
  });
  expect(f.read()).toEqual({ alice: "active" });
  expect(f.read()?.bob).toBeUndefined();
  f.subscription.receive({ type: "status", status: "disconnected" });
  expect(f.read()).toEqual({ alice: "active" });
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["alice", "offline"]],
  });
  expect(f.read()).toEqual({ alice: "active" });
  f.subscription.receive(ready);
  await cache.receive(ready);
  expect(f.requests).toEqual([
    ["alice", "bob"],
    ["alice", "bob"],
  ]);
  expect(f.read()).toEqual({ alice: "active" });
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["bob", "away"]],
  });
  expect(f.read()).toEqual({ bob: "away" });
  cache.dispose();
  f.queryClient.clear();
});

test("a replacement clears removed and omitted actors, and ignores events from another organization", () => {
  const f = fixture();
  const remove = f.subscription.register(["alice"]);
  f.flush();
  f.subscription.receive({ type: "ready", version: 1 });
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["alice", "offline"]],
  });
  expect(f.read()).toEqual({ alice: "offline" });
  remove();
  f.subscription.register(["bob"]);
  f.flush();
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "previous-workspace",
    entries: [["bob", "active"]],
  });
  expect(f.read()).toEqual({});
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["alice", "active"]],
  });
  expect(f.read()).toEqual({});
  f.queryClient.clear();
});

test("old desktop bridges without presence capability leave actors unknown", () => {
  const f = fixture();
  f.subscription.attach({});
  f.subscription.register(["alice"]);
  f.flush();
  f.subscription.receive({ type: "ready", version: 1 });
  expect(f.requests).toEqual([]);
  expect(f.read()).toEqual({});
  f.queryClient.clear();
});

test("a rejected presence watch retries unchanged identities once on registration", async () => {
  const f = fixture();
  let attempts = 0;
  f.subscription.attach({
    watchPresence: async () => {
      if (++attempts === 1) throw new Error("offline");
    },
  });
  f.subscription.register(["alice"]);
  f.subscription.receive({ type: "ready", version: 1 });
  f.flush();
  await Promise.resolve();
  for (let i = 0; i < 2; i++) {
    f.subscription.register(["alice"]);
    f.flush();
  }
  expect(attempts).toBe(2);
  f.queryClient.clear();
});

test("a late rejected watch cannot clear a newer successful subscription", async () => {
  const f = fixture();
  let reject!: (reason: Error) => void;
  let first = true;
  f.subscription.attach({
    watchPresence: async () => {
      if (first) {
        first = false;
        await new Promise<void>((_, fail) => {
          reject = fail;
        });
      }
    },
  });
  const remove = f.subscription.register(["alice"]);
  f.flush();
  f.subscription.receive({ type: "ready", version: 1 });
  remove();
  f.subscription.register(["bob"]);
  f.flush();
  f.subscription.receive({
    type: "presence",
    version: 1,
    organizationId: "workspace",
    entries: [["bob", "active"]],
  });
  reject(new Error("Old transport closed"));
  await Promise.resolve();
  await Promise.resolve();
  expect(f.read()).toEqual({ bob: "active" });
  f.queryClient.clear();
});
