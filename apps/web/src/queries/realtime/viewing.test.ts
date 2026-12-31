import { realtimeViewLimit, type RealtimeView } from "@substrate/contracts/realtime";

import { createReadQueue } from "../messaging/unread/read-queue";
import { viewingConnection } from "../messaging/unread/read-state";
import { viewingClock } from "../messaging/unread/test-support";
import { createRealtimeHealth } from "./health";
import { createRealtimeViewing } from "./viewing";
import { expect, test } from "bun:test";

const a = "00000000-0000-4000-8000-00000000000a";
const b = "00000000-0000-4000-8000-00000000000b";

test("the connection hears what its workspace's panes hold, once per change", () => {
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  const pane = createReadQueue(() => true);
  viewing.hold("org:a:", pane, { organizationId: "org", conversationId: a });
  viewing.hold("other:b:", pane, { organizationId: "other", conversationId: b });
  const stop = viewing.bind("org", (views) => sent.push(views));
  viewing.hold("org:a:", pane, { organizationId: "org", conversationId: a });
  viewing.hold("org:a:b", pane, { organizationId: "org", conversationId: a, threadId: b });
  viewing.release("org:a:", pane);
  viewing.release("org:missing:", pane);
  stop();
  viewing.release("org:a:b", pane);
  expect(sent).toEqual([
    [{ conversationId: a }],
    [{ conversationId: a }, { conversationId: a, threadId: b }],
    [{ conversationId: a, threadId: b }],
  ]);
  expect(viewing.isBound("org")).toBe(false);
});

test("only the allowed number of views is sent, and a waiting view replaces a released one", () => {
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  const views = Array.from({ length: realtimeViewLimit + 1 }, () => ({
    conversationId: crypto.randomUUID(),
  }));
  const pane = createReadQueue(() => true);
  for (const view of views)
    viewing.hold(view.conversationId, pane, { organizationId: "org", ...view });
  const secondPane = createReadQueue(() => true);
  const first = views[0]!;
  viewing.hold(first.conversationId, secondPane, { organizationId: "org", ...first });
  viewing.bind("org", (held) => sent.push(held));
  expect(sent).toEqual([views.slice(0, realtimeViewLimit)]);
  viewing.release(first.conversationId, secondPane);
  expect(sent).toHaveLength(1);
  viewing.release(first.conversationId, pane);
  expect(sent.at(-1)).toEqual(views.slice(1));
});

test("a pane's hold and release wait for its reads, and live needs a bound connection", async () => {
  const health = createRealtimeHealth();
  const tracked = health.open("org");
  tracked.update({ socket: "connected", health: "fresh" });
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  const queue = createReadQueue(() => health.isOpen("org"));
  const connection = viewingConnection("org", "org:a:", { conversationId: a }, queue, {
    health,
    viewing,
  });
  expect(connection.isLive()).toBe(false);
  viewing.bind("org", (views) => sent.push(views));
  expect(connection.isLive()).toBe(true);
  const read = Promise.withResolvers<void>();
  const reading = queue("read", () => read.promise);
  const held = connection.hold(true);
  const released = connection.hold(false);
  await Promise.resolve();
  expect(sent).toEqual([[]]);
  read.resolve();
  await Promise.all([reading, held, released]);
  expect(sent).toEqual([[], [{ conversationId: a }], []]);
  let changes = 0;
  const unwatch = connection.watchLive(() => changes++);
  tracked.update({ socket: "disconnected" });
  tracked.update({ socket: "connected" });
  tracked.update({ health: "fresh" });
  unwatch();
  expect(changes).toBe(1);
});

test("a delayed release leaves a replacement pane viewing the same conversation", async () => {
  const health = createRealtimeHealth();
  health.open("org");
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  viewing.bind("org", (views) => sent.push(views));
  const pane = (queue: ReturnType<typeof createReadQueue>) =>
    viewingConnection("org", "org:a:", { conversationId: a }, queue, { health, viewing });
  const queue = createReadQueue(() => health.isOpen("org"));
  const original = pane(queue);
  await original.hold(true);
  const read = Promise.withResolvers<void>();
  const reading = queue("read", () => read.promise);
  const release = original.hold(false);
  const replacement = pane(createReadQueue(() => health.isOpen("org")));
  await replacement.hold(true);
  read.resolve();
  await Promise.all([reading, release]);
  expect(sent).toEqual([[], [{ conversationId: a }]]);
  await replacement.hold(false);
  expect(sent.at(-1)).toEqual([]);
});

test("a pane can switch keys before releasing its previous view", async () => {
  const health = createRealtimeHealth();
  health.open("org");
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  viewing.bind("org", (views) => sent.push(views));
  const queue = createReadQueue(() => health.isOpen("org"));
  const timeline = viewingConnection("org", "org:a:", { conversationId: a }, queue, {
    health,
    viewing,
  });
  const thread = viewingConnection("org", "org:a:b", { conversationId: a, threadId: b }, queue, {
    health,
    viewing,
  });
  await timeline.hold(true);
  await thread.hold(true);
  await timeline.hold(false);
  expect(sent.at(-1)).toEqual([{ conversationId: a, threadId: b }]);
  await thread.hold(false);
  expect(sent.at(-1)).toEqual([]);
});

test("sign-out drops queued reads and holds but a failed read cannot block release", async () => {
  let open = true;
  const queue = createReadQueue(() => open);
  const read = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const calls: string[] = [];
  const first = queue("read", () => {
    started.resolve();
    return read.promise;
  });
  await started.promise;
  const later = queue("read", () => {
    calls.push("read");
  });
  const held = queue("hold", () => {
    calls.push("hold");
  });
  const released = queue("release", () => {
    calls.push("release");
  });
  open = false;
  read.reject(new Error("offline"));
  const results = await Promise.allSettled([first, later, held, released]);
  expect(results.map((result) => result.status)).toEqual([
    "rejected",
    "rejected",
    "fulfilled",
    "fulfilled",
  ]);
  expect(calls).toEqual(["release"]);
});

test("a lost connection is reported after 5 s while the workspace stays open, never after it closes", async () => {
  await using time = await viewingClock();
  const health = createRealtimeHealth();
  const viewing = createRealtimeViewing();
  viewing.bind("org", () => {});
  const queue = createReadQueue(() => health.isOpen("org"));
  const connection = viewingConnection("org", "org:a:", { conversationId: a }, queue, {
    clock: time.clock,
    health,
    viewing,
  });
  let reported = 0;
  const connect = () => {
    const tracked = health.open("org");
    tracked.update({ socket: "connected", health: "fresh" });
    return tracked;
  };
  let tracked = connect();
  const unwatch = connection.watchLive(() => reported++);
  tracked.update({ socket: "disconnected" });
  await time.advance(4_000);
  expect(reported).toBe(0);
  await time.advance(1_000);
  expect(reported).toBe(1);
  tracked.update({ socket: "connected", health: "fresh" });
  expect(reported).toBe(2);
  tracked.update({ socket: "disconnected" });
  tracked.close();
  await time.advance(10_000);
  expect(reported).toBe(2);
  expect(connection.isOpen()).toBe(false);
  tracked = connect();
  expect(reported).toBe(3);
  tracked.update({ socket: "forbidden" });
  await time.advance(10_000);
  expect(reported).toBe(3);
  expect(connection.isOpen()).toBe(false);
  unwatch();
});
