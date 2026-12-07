import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { createPresenceHub } from "./presence-hub";
import { expect, test } from "bun:test";

function connection() {
  const watch: string[][] = [];
  const views: unknown[][] = [];
  const activity: string[] = [];
  const sent = { watch, views, activity };
  let emit: (event: RealtimeUpdate) => void = () => {};
  return {
    sent,
    emit: (event: RealtimeUpdate) => emit(event),
    api: {
      onEvent: (callback: (event: RealtimeUpdate) => void) => {
        emit = callback;
        return () => {};
      },
      watchPresence: async ({ actorIds }: { actorIds: string[] }) => void sent.watch.push(actorIds),
      setViewing: async ({ views }: { views: unknown[] }) => void sent.views.push(views),
      setPresenceActivity: async ({ activity }: { activity: string }) =>
        void sent.activity.push(activity),
    },
  };
}

test("the hub watches every person the screens show, once, and stops when they close", () => {
  const hub = createPresenceHub();
  const socket = connection();
  hub.attach(socket.api, "org");
  const list = hub.register(["a", "b"]);
  const header = hub.register(["b", "c"]);
  expect(socket.sent.watch.at(-1)?.toSorted()).toEqual(["a", "b", "c"]);
  header();
  expect(socket.sent.watch.at(-1)?.toSorted()).toEqual(["a", "b"]);
  list();
  expect(socket.sent.watch.at(-1)).toEqual([]);
});

test("states come from this workspace's presence events only", () => {
  const hub = createPresenceHub();
  const socket = connection();
  hub.attach(socket.api, "org");
  socket.emit({ version: 1, type: "presence", organizationId: "other", entries: [["a", "away"]] });
  expect(hub.state("a")).toBe("unknown");
  socket.emit({ version: 1, type: "presence", organizationId: "org", entries: [["a", "active"]] });
  expect(hub.state("a")).toBe("active");
});

test("Reconnecting shows only after a connection that worked starts again", () => {
  const hub = createPresenceHub();
  const socket = connection();
  hub.attach(socket.api, "org");
  socket.emit({ type: "status", status: "connecting" });
  expect(hub.reconnecting()).toBe(false);
  socket.emit({ type: "status", status: "connected" });
  socket.emit({ type: "status", status: "connecting" });
  expect(hub.reconnecting()).toBe(true);
});

test("hints are live only after the cache syncs on a connected socket, until it drops", () => {
  const hub = createPresenceHub();
  const socket = connection();
  hub.attach(socket.api, "org");
  socket.emit({ type: "status", status: "connected" });
  expect(hub.live()).toBe(false);
  hub.synced();
  expect(hub.live()).toBe(true);
  socket.emit({ type: "status", status: "connecting" });
  expect(hub.live()).toBe(false);
  // A sync that ends while the socket is down does not restore trust.
  hub.synced();
  expect(hub.live()).toBe(false);
  socket.emit({ type: "status", status: "connected" });
  socket.emit({ version: 1, type: "ready" });
  expect(hub.live()).toBe(false);
  hub.synced();
  expect(hub.live()).toBe(true);
});

test("an open conversation is a view until its screen lets go", () => {
  const hub = createPresenceHub();
  const socket = connection();
  hub.attach(socket.api, "org");
  const release = hub.view({ conversationId: "c" });
  expect(socket.sent.views.at(-1)).toEqual([{ conversationId: "c" }]);
  release();
  expect(socket.sent.views.at(-1)).toEqual([]);
});
