import { createRealtimeConnection, type RealtimeTransportHandlers } from "./connection.ts";
import type { RealtimeUpdate } from "./protocol.ts";
import { afterEach, expect, jest, test } from "bun:test";

const ready = JSON.stringify({ version: 1, type: "ready" });
const actorA = "00000000-0000-4000-8000-000000000001";
const actorB = "00000000-0000-4000-8000-000000000002";

interface TestSocket extends RealtimeTransportHandlers {
  url: string;
  closed: boolean;
  sent: string[];
  failSend: boolean;
}

function fixture({
  handshakeTimeout,
  fail = false,
  presence = false,
}: { handshakeTimeout?: number; fail?: boolean; presence?: boolean } = {}) {
  const sockets: TestSocket[] = [];
  const updates: RealtimeUpdate[] = [];
  const retries: { callback: () => void; delay: number }[] = [];
  const connection = createRealtimeConnection({
    origin: "https://api.example.test",
    emit: (event) => updates.push(event),
    handshakeTimeout,
    presence,
    random: () => 1,
    schedule: (callback, delay) => {
      retries.push({ callback, delay });
      return setTimeout(() => {}, 0);
    },
    open(url, handlers) {
      if (fail) throw new Error("socket unavailable");
      const socket: TestSocket = {
        ...handlers,
        url: url.href,
        closed: false,
        sent: [],
        failSend: false,
      };
      sockets.push(socket);
      return {
        send(text) {
          if (socket.failSend) {
            socket.failSend = false;
            throw new Error("socket closed during send");
          }
          socket.sent.push(text);
        },
        close() {
          socket.closed = true;
        },
      };
    },
  });
  return { connection, sockets, updates, retries };
}

afterEach(() => {
  jest.useRealTimers();
});

test("a new connect closes the previous socket and fences its callbacks and pending retry", () => {
  const f = fixture();
  f.connection.connect({ organizationId: "first" });
  const first = f.sockets[0]!;
  first.end();
  const stale = f.retries[0]!;
  f.connection.connect({ organizationId: "second" });
  expect(first.closed).toBe(true);
  expect(f.sockets).toHaveLength(2);
  expect(f.sockets[1]!.url).toBe("wss://api.example.test/api/v1/realtime?organizationId=second");
  stale.callback();
  first.message(ready);
  first.end();
  expect(f.sockets).toHaveLength(2);
  expect(f.retries).toHaveLength(1);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connecting" });
});

test("disconnect closes the socket and a pending retry cannot reopen it", () => {
  const f = fixture();
  f.connection.connect({ organizationId: null });
  f.sockets[0]!.end();
  f.connection.disconnect();
  f.retries[0]!.callback();
  f.sockets[0]!.end();
  expect(f.sockets).toHaveLength(1);
  expect(f.retries).toHaveLength(1);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
});

test("backoff doubles up to its bound and ready resets it", () => {
  const f = fixture();
  f.connection.connect({ organizationId: "org" });
  for (let index = 0; index < 8; index++) {
    f.sockets[index]!.end();
    f.retries[index]!.callback();
  }
  expect(f.retries.map((retry) => retry.delay)).toEqual([
    500, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
  ]);
  f.sockets.at(-1)!.message(ready);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connected" });
  f.sockets.at(-1)!.end();
  expect(f.retries.at(-1)!.delay).toBe(500);
});

test("forbidden endings stop retrying until an explicit connect", () => {
  const f = fixture();
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.end(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "forbidden" });
  expect(f.retries).toHaveLength(0);
  f.connection.connect({ organizationId: "org" });
  f.sockets[1]!.message(ready);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connected" });
});

test("a transport that fails to open schedules a retry", () => {
  const f = fixture({ fail: true });
  f.connection.connect({ organizationId: "org" });
  expect(f.updates).toEqual([
    { type: "status", status: "connecting" },
    { type: "status", status: "disconnected" },
  ]);
  expect(f.retries).toHaveLength(1);
});

test("only valid events for the connected workspace are delivered", () => {
  const f = fixture();
  f.connection.connect({ organizationId: "org" });
  const change = (organizationId: string) =>
    JSON.stringify({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId,
      domain: "tasks",
    });
  f.sockets[0]!.message("not-json");
  f.sockets[0]!.message(JSON.stringify({ version: 2, type: "ready" }));
  f.sockets[0]!.message(change("other"));
  expect(f.updates).toEqual([{ type: "status", status: "connecting" }]);
  f.sockets[0]!.message(change("org"));
  expect(f.updates.at(-1)).toMatchObject({ type: "change", organizationId: "org" });
});

test("handshake timeout ends and closes a socket that never becomes ready", () => {
  jest.useFakeTimers();
  const f = fixture({ handshakeTimeout: 10_000 });
  f.connection.connect({ organizationId: "org" });
  jest.advanceTimersByTime(10_000);
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.retries).toHaveLength(1);
  f.retries[0]!.callback();
  f.sockets[1]!.message(ready);
  jest.advanceTimersByTime(10_000);
  expect(f.sockets[1]!.closed).toBe(false);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connected" });
});

test("presence is opt-in and sends only changed activity and sorted unique watch sets", () => {
  const f = fixture({ presence: true });
  f.connection.setPresenceActivity({ activity: "active" });
  f.connection.watchPresence({ actorIds: [actorB, actorA, actorB] });
  f.connection.connect({ organizationId: "org" });
  const socket = f.sockets[0]!;
  expect(new URL(socket.url).searchParams.get("presence")).toBe("1");
  expect(socket.sent).toEqual([]);
  socket.message(ready);
  expect(socket.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.activity", activity: "active" },
    { type: "presence.watch", actorIds: [actorA, actorB] },
  ]);
  f.connection.setPresenceActivity({ activity: "active" });
  f.connection.watchPresence({ actorIds: [actorA, actorB] });
  socket.message(ready);
  expect(socket.sent).toHaveLength(2);
  f.connection.setPresenceActivity({ activity: "away" });
  f.connection.watchPresence({ actorIds: [] });
  expect(socket.sent.slice(2).map((text) => JSON.parse(text))).toEqual([
    { type: "presence.activity", activity: "away" },
    { type: "presence.watch", actorIds: [] },
  ]);
  expect(() =>
    f.connection.watchPresence({
      actorIds: Array.from({ length: 101 }, () => crypto.randomUUID()),
    }),
  ).toThrow();
  f.connection.disconnect();
});

test("presence replays the latest disconnected state and ignores stale sockets", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  const first = f.sockets[0]!;
  first.message(ready);
  first.end();
  f.connection.setPresenceActivity({ activity: "away" });
  f.connection.watchPresence({ actorIds: [actorB] });
  const sent = first.sent.length;
  f.retries[0]!.callback();
  first.message(ready);
  expect(first.sent).toHaveLength(sent);
  const next = f.sockets[1]!;
  expect(next.sent).toEqual([]);
  next.message(ready);
  expect(next.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.activity", activity: "away" },
    { type: "presence.watch", actorIds: [actorB] },
  ]);
  f.connection.disconnect();
});

test("clients without presence support never opt in or send presence", () => {
  const f = fixture();
  f.connection.setPresenceActivity({ activity: "active" });
  f.connection.watchPresence({ actorIds: [actorA] });
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.message(ready);
  expect(new URL(f.sockets[0]!.url).searchParams.has("presence")).toBe(false);
  expect(f.sockets[0]!.sent).toEqual([]);
  f.connection.disconnect();
});

test("presence snapshots must be valid and match the connected workspace", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  const snapshot: Extract<RealtimeUpdate, { type: "presence" }> = {
    version: 1,
    type: "presence",
    organizationId: "org",
    entries: [[actorB, "away"]],
  };
  const socket = f.sockets[0]!;
  socket.message(JSON.stringify({ ...snapshot, organizationId: "other" }));
  socket.message(JSON.stringify({ ...snapshot, entries: [[actorB, "unknown"]] }));
  expect(f.updates).toEqual([{ type: "status", status: "connecting" }]);
  socket.message(JSON.stringify(snapshot));
  expect(f.updates.at(-1)).toEqual(snapshot);
  f.connection.disconnect();
});

test("a failed presence send cannot escape the caller and reconnect replays latest state", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  const first = f.sockets[0]!;
  first.message(ready);
  first.failSend = true;
  expect(() => f.connection.setPresenceActivity({ activity: "active" })).not.toThrow();
  expect(first.closed).toBe(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries).toHaveLength(1);
  expect(() => f.connection.setPresenceActivity({ activity: "away" })).not.toThrow();
  f.connection.watchPresence({ actorIds: [actorA] });
  f.retries[0]!.callback();
  first.message(ready);
  first.end();
  const next = f.sockets[1]!;
  next.message(ready);
  expect(next.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.activity", activity: "away" },
    { type: "presence.watch", actorIds: [actorA] },
  ]);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connected" });
  expect(f.retries).toHaveLength(1);
  f.connection.disconnect();
});

test("a failed ready replay does not announce a connected socket", () => {
  const f = fixture({ presence: true });
  f.connection.setPresenceActivity({ activity: "active" });
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.failSend = true;
  f.sockets[0]!.message(ready);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.retries).toHaveLength(1);
  f.connection.disconnect();
});

test("an explicit workspace switch drops the previous workspace's watched actors", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "first" });
  f.connection.watchPresence({ actorIds: [actorA] });
  f.sockets[0]!.message(ready);
  f.connection.connect({ organizationId: "second" });
  f.sockets[1]!.message(ready);
  expect(f.sockets[1]!.sent).toEqual([]);
  f.connection.watchPresence({ actorIds: [actorB] });
  expect(JSON.parse(f.sockets[1]!.sent.at(-1)!)).toEqual({
    type: "presence.watch",
    actorIds: [actorB],
  });
  f.connection.disconnect();
});

test("disconnect then same-workspace connect does not reuse another account's watches", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  f.connection.watchPresence({ actorIds: [actorA] });
  f.sockets[0]!.message(ready);
  f.connection.disconnect();
  f.connection.connect({ organizationId: "org" });
  f.sockets[1]!.message(ready);
  expect(f.sockets[1]!.sent).toEqual([]);
  f.connection.disconnect();
});

test("explicit same-workspace connect resets watches when account identity is unknown", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  f.connection.watchPresence({ actorIds: [actorA] });
  f.sockets[0]!.message(ready);
  f.connection.connect({ organizationId: "org" });
  f.sockets[1]!.message(ready);
  expect(f.sockets[1]!.sent).toEqual([]);
  f.connection.disconnect();
});

test("ready skips empty watches, but clearing a live watch still sends an empty replacement", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.message(ready);
  expect(f.sockets[0]!.sent).toEqual([]);
  f.connection.watchPresence({ actorIds: [actorA] });
  f.connection.watchPresence({ actorIds: [] });
  expect(f.sockets[0]!.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.watch", actorIds: [actorA] },
    { type: "presence.watch", actorIds: [] },
  ]);
  f.connection.disconnect();
});

test("refresh sends one actorIds-only watch frame even when the normalized set is unchanged", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.message(ready);
  f.connection.watchPresence({ actorIds: [actorB, actorA] });
  f.connection.watchPresence({ actorIds: [actorA, actorB, actorA] });
  expect(f.sockets[0]!.sent).toHaveLength(1);
  f.connection.watchPresence({ actorIds: [actorB, actorA, actorB], refresh: true });
  expect(f.sockets[0]!.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.watch", actorIds: [actorA, actorB] },
    { type: "presence.watch", actorIds: [actorA, actorB] },
  ]);
  f.connection.watchPresence({ actorIds: [actorA, actorB], refresh: false });
  expect(f.sockets[0]!.sent).toHaveLength(2);
  f.connection.disconnect();
});
