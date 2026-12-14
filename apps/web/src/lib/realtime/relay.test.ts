import type { MeetingSnapshot } from "@substrate/contracts/meetings";
import type { RealtimeStatus, RealtimeUpdate } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import {
  environmentManager,
  QueryClient,
  QueryObserver,
  type QueryKey,
} from "@tanstack/react-query";

import { createRealtimeRelaySource, createRelayedRealtime, type RelayChannel } from "./relay";
import { queryDefaults } from "@/queries/defaults";
import { queryKeys } from "@/queries/keys";
import { meetingQueryOptions } from "@/queries/meetings/options";
import { meetingRingListOptions } from "@/queries/meetings/rings";
import { createRealtimeHealth } from "@/queries/realtime/health";
import { testRealtimeCache } from "@/queries/realtime/test-support";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** BroadcastChannel semantics in memory: a message reaches every other open channel. */
function channelBus() {
  const open = new Set<RelayChannel>();
  let posts = 0;
  const channel = (): RelayChannel => {
    const self: RelayChannel = {
      onmessage: null,
      postMessage(message) {
        posts++;
        for (const other of open) if (other !== self) other.onmessage?.({ data: message });
      },
      close: () => void open.delete(self),
    };
    open.add(self);
    return self;
  };
  return { channel, posts: () => posts };
}

const page = { addEventListener: () => {}, removeEventListener: () => {} };

/**
 * A workspace window's relay source and a meeting window wired as `RealtimeConnection` does. The
 * workspace socket became ready at 0 (unless `sourceLive` is false); the meeting window opens a
 * minute later, and its page clock starts then.
 */
function windows({ sourceLive = true }: { sourceLive?: boolean } = {}) {
  let time = 0;
  const now = () => time;
  const bus = channelBus();
  let status: RealtimeStatus = sourceLive ? "connected" : "connecting";
  const source = createRealtimeRelaySource(() => status, { channel: bus.channel(), now });
  if (sourceLive) source.send({ version: 1, type: "ready" });
  const openedAt = 60_000;
  time = openedAt;
  const renewals: (() => void)[] = [];
  const relayed = createRelayedRealtime({
    channel: bus.channel(),
    now,
    page,
    schedule: (callback) => {
      renewals.push(callback);
      return setInterval(() => {}, 1 << 30);
    },
    cancel: (timer) => clearInterval(timer),
  });
  const client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaults, staleTime: 0, retry: false } },
  });
  client.mount();
  let reads = 0;
  const read = async () => {
    reads++;
    return ["message"];
  };
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.messages("org", "conversation"),
    initialData: ["message"],
    staleTime: Infinity,
    queryFn: read,
  });
  const stop = observer.subscribe(() => {});
  const health = createRealtimeHealth();
  const tracked = health.open("org");
  const cache = testRealtimeCache(client, {
    onHealth: (value) => tracked.update({ health: value }),
    now: () => time - openedAt,
  });
  relayed.onEvent((event) => {
    if (event.type === "status") tracked.update({ socket: event.status });
    else if (event.type !== "presence") void cache.receive(event);
  });
  return {
    source,
    relayed,
    bus,
    client,
    health,
    live: () => health.isLive("org"),
    reads: () => reads,
    resetReads: () => (reads = 0),
    setStatus: (next: RealtimeStatus) => {
      status = next;
      source.send({ type: "status", status: next });
    },
    /** Moves the clock only. */
    tick(ms: number) {
      time += ms;
    },
    /** Moves the clock and runs the meeting window's renewal timer. */
    advance(ms: number) {
      time += ms;
      for (const renew of renewals) renew();
    },
    [Symbol.dispose]() {
      cache.dispose();
      stop();
      client.unmount();
      client.clear();
      source.close();
    },
  };
}

const change = (id = crypto.randomUUID()): Extract<RealtimeUpdate, { type: "change" }> => ({
  version: 1,
  type: "change",
  id,
  organizationId: "org",
  domain: "tasks",
});

test("a workspace window without a meeting window posts nothing", () => {
  const bus = channelBus();
  const source = createRealtimeRelaySource(() => "connected", { channel: bus.channel() });
  for (let index = 0; index < 10; index++) source.send(change());
  expect(bus.posts()).toBe(0);
  source.close();
});

test("the source posts while a meeting window is subscribed and stops when it unsubscribes", async () => {
  using f = windows();
  await f.relayed.connect({ organizationId: "org" });
  const before = f.bus.posts();
  f.source.send(change());
  expect(f.bus.posts() - before).toBe(1);
  await f.relayed.disconnect();
  const afterClose = f.bus.posts();
  f.source.send(change());
  expect(f.bus.posts()).toBe(afterClose);
});

test("a subscription that is not renewed for a minute ends", () => {
  let time = 0;
  const bus = channelBus();
  const source = createRealtimeRelaySource(() => "connected", {
    channel: bus.channel(),
    now: () => time,
  });
  bus.channel().postMessage({ type: "subscribe", id: "closed-window" });
  const subscribed = bus.posts();
  source.send(change());
  expect(bus.posts() - subscribed).toBe(1);
  time += 61_000;
  const expired = bus.posts();
  source.send(change());
  expect(bus.posts()).toBe(expired);
  source.close();
});

test("a meeting window with a live source goes live without reading its loaded views again", async () => {
  using f = windows();
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  expect(f.live()).toBe(true);
  expect(f.reads()).toBe(0);
});

/**
 * The reads a meeting window makes as it opens, as the routes and the meeting view make them: the
 * session and the current workspace in route guards, the app settings seeded by the guard, the
 * selected conversation, its members (a channel) and the meeting snapshot in the view.
 */
async function openMeetingWindow(f: ReturnType<typeof windows>) {
  const reads: string[] = [];
  const reader = (name: string) => async () => {
    reads.push(name);
    return { name };
  };
  await f.client.query({
    queryKey: queryKeys.session,
    queryFn: reader("get-session"),
    staleTime: Infinity,
  });
  await f.client.query({
    queryKey: queryKeys.organizationSummary("org"),
    queryFn: reader("organizations/current"),
    staleTime: Infinity,
  });
  f.client.setQueryData(queryKeys.organizationApps("org", "user"), { name: "apps" });
  const view = (queryKey: QueryKey, name: string, staleTime = 0) =>
    new QueryObserver(f.client, { queryKey, queryFn: reader(name), staleTime });
  const views = [
    // Seeded by the workspace guard from the current workspace's response.
    view(queryKeys.organizationApps("org", "user"), "organizations/apps", 30_000),
    view(
      queryKeys.conversationList("org", "conversation"),
      "messaging/conversations?conversationId",
    ),
    view(queryKeys.conversationMembers("org", "conversation"), "messaging/conversations/members"),
    view(queryKeys.meeting("org", "conversation"), "meetings/snapshot"),
  ];
  const stops = views.map((view) => view.subscribe(() => {}));
  await advanceTimersAsync(10);
  return {
    reads,
    [Symbol.dispose]: () => stops.forEach((stop) => stop()),
  };
}

test("opening a meeting window on a channel reads each of its 5 queries once", async () => {
  using f = windows();
  using opened = await openMeetingWindow(f);
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  expect(f.live()).toBe(true);
  expect(opened.reads.toSorted()).toEqual([
    "get-session",
    "meetings/snapshot",
    "messaging/conversations/members",
    "messaging/conversations?conversationId",
    "organizations/current",
  ]);
});

test("a change the workspace received while the meeting window loaded reads only what it touches", async () => {
  using f = windows();
  using opened = await openMeetingWindow(f);
  f.tick(1_000);
  f.source.send({
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org",
    domain: "meetings",
    conversationId: "conversation",
  });
  f.tick(1_000);
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  expect(opened.reads.filter((name) => name === "meetings/snapshot")).toHaveLength(2);
  expect(opened.reads).toHaveLength(6);
});

test("a meeting window whose source has not been ready reads everything once the source is", async () => {
  using f = windows({ sourceLive: false });
  using opened = await openMeetingWindow(f);
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  expect(f.live()).toBe(false);
  f.tick(1_000);
  f.setStatus("connected");
  f.source.send({ version: 1, type: "ready", replay: { coveredMs: 0, changes: [] } });
  await advanceTimersAsync(100);
  expect(f.live()).toBe(true);
  // The 4 mounted views and the session are read again, as before this window could resume.
  expect(opened.reads).toHaveLength(5 + 4 + 1);
});

test("the source losing its socket makes the meeting window fall back to its polls", async () => {
  using f = windows();
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  f.setStatus("disconnected");
  expect(f.live()).toBe(false);
});

test("a silent source makes the meeting window fall back, and an answer again resyncs it", async () => {
  using f = windows();
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  f.resetReads();
  f.source.close();
  f.advance(15_000);
  f.advance(15_000);
  f.advance(15_000);
  f.advance(15_000);
  expect(f.live()).toBe(false);
  const source = createRealtimeRelaySource(() => "connected", { channel: f.bus.channel() });
  f.advance(15_000);
  await advanceTimersAsync(100);
  expect(f.live()).toBe(true);
  expect(f.reads()).toBe(1);
  source.close();
});

test("a resumed ready that the workspace socket relays reads nothing in the meeting window", async () => {
  using f = windows();
  await f.relayed.connect({ organizationId: "org" });
  await advanceTimersAsync(100);
  f.resetReads();
  f.setStatus("connecting");
  f.source.send({
    version: 1,
    type: "ready",
    resumed: true,
    replay: { coveredMs: 0, changes: [] },
  });
  f.setStatus("connected");
  await advanceTimersAsync(100);
  expect(f.reads()).toBe(0);
  expect(f.live()).toBe(true);
});

test("the meeting window's prejoin snapshot and ring list poll only while the workspace socket is not live", async () => {
  using f = windows();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  let reads = 0;
  // Before joining: no call yet.
  const snapshot: MeetingSnapshot = {
    availability: "available",
    conversationId: "conversation",
    call: null,
  };
  const rings = { rings: [], serverNow: "2026-12-05T10:00:00.000Z" };
  const readSnapshot = async () => {
    reads++;
    return snapshot;
  };
  const readRings = async () => {
    reads++;
    return rings;
  };
  // As the meeting window renders them: `live` from the window's realtime health.
  const snapshotPoll = (live: boolean) => ({
    ...meetingQueryOptions("org", "conversation", undefined, undefined, live),
    initialData: snapshot,
    staleTime: Infinity,
    queryFn: readSnapshot,
  });
  const ringPoll = (live: boolean) => ({
    ...meetingRingListOptions("org", "conversation", "call", live),
    initialData: rings,
    staleTime: Infinity,
    queryFn: readRings,
  });
  const snapshotView = new QueryObserver(f.client, snapshotPoll(f.live()));
  const ringView = new QueryObserver(f.client, ringPoll(f.live()));
  const stopHealth = f.health.subscribe(() => {
    snapshotView.setOptions(snapshotPoll(f.live()));
    ringView.setOptions(ringPoll(f.live()));
  });
  const stops = [snapshotView.subscribe(() => {}), ringView.subscribe(() => {})];
  const readsIn = async (ms: number) => {
    const before = reads;
    await advanceTimersAsync(ms, 1_000);
    return reads - before;
  };
  try {
    await f.relayed.connect({ organizationId: "org" });
    await advanceTimersAsync(100);
    expect(f.live()).toBe(true);
    expect(await readsIn(5 * 60_000)).toBe(0);
    f.setStatus("disconnected");
    expect(await readsIn(5 * 60_000)).toBe(10 + 5);
  } finally {
    stopHealth();
    stops.forEach((stop) => stop());
    environmentManager.setIsServer(() => wasServer);
  }
});

test("replay overflow covers only the changes after the last dropped change", () => {
  let time = 0;
  const bus = channelBus();
  const source = createRealtimeRelaySource(() => "connected", {
    channel: bus.channel(),
    now: () => time,
  });
  type Message = Parameters<RelayChannel["postMessage"]>[0];
  const answers: Extract<Message, { type: "state" }>[] = [];
  const peer = bus.channel();
  peer.onmessage = ({ data }) => {
    if (data.type === "state") answers.push(data);
  };
  source.send({ version: 1, type: "ready" });
  const ids = Array.from({ length: 1_001 }, () => crypto.randomUUID());
  for (const id of ids) {
    time++;
    source.send(change(id));
  }
  time++;
  peer.postMessage({ type: "subscribe", id: "new-window" });
  expect(answers[0]?.replay?.coveredMs).toBe(1_000);
  expect(answers[0]?.replay?.changes.map(({ id }) => id)).toEqual(ids.slice(1));
  expect(answers[0]?.replay?.changes[0]?.ageMs).toBe(1_000);
  expect(answers[0]?.replay?.changes.at(-1)?.ageMs).toBe(1);
  source.close();
  peer.close();
});

test("a delayed relay answer advances both replay coverage and change ages", async () => {
  const bus = channelBus();
  const peer = bus.channel();
  const relayed = createRelayedRealtime({
    channel: bus.channel(),
    id: "window",
    now: () => 1_500,
    page,
  });
  const events: RealtimeUpdate[] = [];
  relayed.onEvent((event) => events.push(event));
  await relayed.connect({ organizationId: "org" });
  const missed = { ...change(), ageMs: 200 };
  peer.postMessage({
    type: "state",
    id: "window",
    status: "connected",
    fresh: true,
    sentAt: 1_000,
    replay: { coveredMs: 1_000, changes: [missed] },
  });
  expect(events).toEqual([
    { type: "status", status: "connected" },
    {
      version: 1,
      type: "ready",
      replay: { coveredMs: 1_500, changes: [{ ...missed, ageMs: 700 }] },
    },
  ]);
  await relayed.disconnect();
  peer.close();
});

test("updates after source silence cannot avoid a full resync when its answer returns", async () => {
  let time = 0;
  let renew = () => {};
  const bus = channelBus();
  const peer = bus.channel();
  const relayed = createRelayedRealtime({
    channel: bus.channel(),
    id: "window",
    now: () => time,
    page,
    schedule: (callback) => {
      renew = callback;
      return setInterval(() => {}, 1 << 30);
    },
  });
  const events: RealtimeUpdate[] = [];
  relayed.onEvent((event) => events.push(event));
  await relayed.connect({ organizationId: "org" });
  peer.postMessage({
    type: "state",
    id: "window",
    status: "connected",
    fresh: true,
    sentAt: 0,
  });
  time = 46_000;
  renew();
  expect(events.at(-1)).toEqual({ type: "status", status: "disconnected" });
  const update = change();
  peer.postMessage({ type: "update", update });
  expect(events.at(-1)).toEqual(update);
  peer.postMessage({
    type: "state",
    id: "window",
    status: "connected",
    fresh: false,
    sentAt: time,
    replay: { coveredMs: 30_000, changes: [] },
  });
  expect(events.slice(-2)).toEqual([
    { type: "status", status: "connected" },
    { version: 1, type: "ready" },
  ]);
  await relayed.disconnect();
  peer.close();
});
