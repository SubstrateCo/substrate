import { realtimeViewLimit, type RealtimeView } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { viewingConnection } from "../messaging/unread/read-state";
import { createRealtimeHealth } from "./health";
import { createRealtimeViewing } from "./viewing";
import { expect, test, vi } from "bun:test";

const a = "00000000-0000-4000-8000-00000000000a";
const b = "00000000-0000-4000-8000-00000000000b";

test("the connection hears what its workspace's panes hold, once per change", () => {
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  viewing.hold("org:a:", { organizationId: "org", conversationId: a });
  viewing.hold("other:b:", { organizationId: "other", conversationId: b });
  const stop = viewing.bind("org", (views) => sent.push(views));
  viewing.hold("org:a:", { organizationId: "org", conversationId: a });
  viewing.hold("org:a:b", { organizationId: "org", conversationId: a, threadId: b });
  viewing.release("org:a:");
  viewing.release("org:missing:");
  stop();
  viewing.release("org:a:b");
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
  for (const view of views) viewing.hold(view.conversationId, { organizationId: "org", ...view });
  viewing.bind("org", (held) => sent.push(held));
  expect(sent).toEqual([views.slice(0, realtimeViewLimit)]);
  viewing.release(views[0]!.conversationId);
  expect(sent.at(-1)).toEqual(views.slice(1));
});

test("a pane's hold and release wait for its reads, and live needs a bound connection", async () => {
  const health = createRealtimeHealth();
  const tracked = health.open("org");
  tracked.update({ socket: "connected", health: "fresh" });
  const viewing = createRealtimeViewing();
  const sent: RealtimeView[][] = [];
  const queue = { current: Promise.resolve<unknown>(undefined) };
  const connection = viewingConnection("org", "org:a:", { conversationId: a }, queue, {
    health,
    viewing,
  });
  expect(connection.isLive()).toBe(false);
  viewing.bind("org", (views) => sent.push(views));
  expect(connection.isLive()).toBe(true);
  const read = Promise.withResolvers<void>();
  queue.current = read.promise;
  connection.hold(true);
  connection.hold(false);
  await Promise.resolve();
  expect(sent).toEqual([[]]);
  read.resolve();
  await queue.current;
  expect(sent).toEqual([[], [{ conversationId: a }], []]);
  let changes = 0;
  const unwatch = connection.watchLive(() => changes++);
  tracked.update({ socket: "disconnected" });
  tracked.update({ socket: "connected" });
  tracked.update({ health: "fresh" });
  unwatch();
  expect(changes).toBe(1);
});

test("a lost connection is reported after 5 s while the workspace stays open, never after it closes", async () => {
  vi.useFakeTimers();
  try {
    const health = createRealtimeHealth();
    const viewing = createRealtimeViewing();
    viewing.bind("org", () => {});
    const queue = { current: Promise.resolve<unknown>(undefined) };
    const connection = viewingConnection("org", "org:a:", { conversationId: a }, queue, {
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
    await advanceTimersAsync(4_000, 1_000);
    expect(reported).toBe(0);
    await advanceTimersAsync(1_000, 1_000);
    expect(reported).toBe(1);
    tracked.update({ socket: "connected", health: "fresh" });
    expect(reported).toBe(2);
    tracked.update({ socket: "disconnected" });
    tracked.close();
    await advanceTimersAsync(10_000, 1_000);
    expect(reported).toBe(2);
    expect(connection.isOpen()).toBe(false);
    tracked = connect();
    expect(reported).toBe(3);
    tracked.update({ socket: "forbidden" });
    await advanceTimersAsync(10_000, 1_000);
    expect(reported).toBe(3);
    expect(connection.isOpen()).toBe(false);
    unwatch();
  } finally {
    vi.useRealTimers();
  }
});
