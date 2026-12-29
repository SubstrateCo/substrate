import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";
import { realtimeSilenceMs, type RealtimeUpdate } from "@substrate/contracts/realtime";

import { createRealtimeConnection, type RealtimeTransportHandlers } from "./connection.ts";
import { afterEach, expect, jest, mock, test } from "bun:test";

const ready = JSON.stringify({ version: 1, type: "ready", compatibility: compatibilityPolicy });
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
  const onIncompatible = mock();
  const onCompatibilityUnknown = mock();
  const connection = createRealtimeConnection({
    origin: "https://api.example.test",
    emit: (event) => updates.push(event),
    handshakeTimeout,
    presence,
    onIncompatible,
    onCompatibilityUnknown,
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
  return { connection, sockets, updates, retries, onIncompatible, onCompatibilityUnknown };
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
  expect(new URL(f.sockets[1]!.url).searchParams.get("organizationId")).toBe("second");
  expect(new URL(f.sockets[1]!.url).searchParams.get("apiProtocol")).toBe(String(apiProtocol));
  stale.callback();
  first.message(ready);
  first.end();
  expect(f.sockets).toHaveLength(2);
  expect(f.retries).toHaveLength(1);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connecting" });
});

test("an incompatible heartbeat stops the socket without retrying or revoking identity", () => {
  const { connection, sockets, updates, retries, onIncompatible } = fixture();
  connection.connect({ organizationId: null });
  const socket = sockets[0]!;
  socket.message(ready);
  const policy = { supportedProtocols: [apiProtocol + 1] };
  socket.message(JSON.stringify({ version: 1, type: "heartbeat", compatibility: policy }));
  socket.end();
  socket.message(ready);
  expect(onIncompatible.mock.calls).toEqual([[policy]]);
  expect(socket.closed).toBe(true);
  expect(retries).toHaveLength(0);
  expect(updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(updates.some((update) => update.type === "status" && update.status === "forbidden")).toBe(
    false,
  );
});

test.each([
  { version: 1, type: "ready" },
  { version: 1, type: "heartbeat" },
  { version: 1, type: "ready", compatibility: { supportedProtocols: [] } },
])("readiness without a valid compatibility policy cannot start downstream work: %j", (frame) => {
  const { connection, sockets, updates, onCompatibilityUnknown } = fixture();
  connection.connect({ organizationId: null });
  const socket = sockets[0]!;
  socket.message(JSON.stringify(frame));
  expect(onCompatibilityUnknown).toHaveBeenCalledTimes(1);
  expect(socket.closed).toBe(true);
  expect(socket.isCurrent()).toBe(false);
  expect(updates).toEqual([
    { type: "status", status: "connecting" },
    { type: "status", status: "disconnected" },
  ]);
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

test("an ended attempt closes its transport and rejects late callbacks before retry", () => {
  const f = fixture();
  f.connection.connect({ organizationId: "org" });
  const first = f.sockets[0]!;
  first.message(ready);
  first.end();
  expect(first.closed).toBe(true);
  expect(first.isCurrent()).toBe(false);
  const updates = f.updates.length;
  first.message(ready);
  first.end(true);
  expect(f.updates).toHaveLength(updates);
  expect(f.retries).toHaveLength(1);
  f.connection.disconnect();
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

test("presence failures after ready back off until a connected heartbeat", () => {
  const f = fixture({ presence: true });
  const heartbeat = JSON.stringify({
    version: 1,
    type: "heartbeat",
    compatibility: compatibilityPolicy,
  });
  f.connection.connect({ organizationId: "org" });
  for (let index = 0; index < 3; index++) {
    const socket = f.sockets[index]!;
    socket.message(heartbeat);
    socket.message(ready);
    socket.end();
    f.retries[index]!.callback();
  }
  const recovered = f.sockets.at(-1)!;
  recovered.message(ready);
  recovered.message(heartbeat);
  recovered.end();
  expect(f.retries.map((retry) => retry.delay)).toEqual([500, 1000, 2000, 500]);
  f.connection.disconnect();
});

test("forbidden endings stop retrying until an explicit connect", () => {
  const f = fixture();
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.end(true);
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.sockets[0]!.isCurrent()).toBe(false);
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
  f.sockets[0]!.message(JSON.stringify({ version: 2, type: "change" }));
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

test.each([
  { name: "workspace switch", organizationId: "second", disconnect: false },
  { name: "same-workspace reconnect after disconnect", organizationId: "first", disconnect: true },
  { name: "explicit same-workspace connect", organizationId: "first", disconnect: false },
])("$name drops previous watches and accepts new ones", ({ organizationId, disconnect }) => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "first" });
  f.connection.watchPresence({ actorIds: [actorA] });
  f.sockets[0]!.message(ready);
  if (disconnect) f.connection.disconnect();
  f.connection.connect({ organizationId });
  f.sockets[1]!.message(ready);
  expect(f.sockets[1]!.sent).toEqual([]);
  f.connection.watchPresence({ actorIds: [actorB] });
  expect(JSON.parse(f.sockets[1]!.sent.at(-1)!)).toEqual({
    type: "presence.watch",
    actorIds: [actorB],
  });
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

test("refresh sends one watch frame that asks for every state, even when the set is unchanged", () => {
  const f = fixture({ presence: true });
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.message(ready);
  f.connection.watchPresence({ actorIds: [actorB, actorA] });
  f.connection.watchPresence({ actorIds: [actorA, actorB, actorA] });
  expect(f.sockets[0]!.sent).toHaveLength(1);
  f.connection.watchPresence({ actorIds: [actorB, actorA, actorB], refresh: true });
  expect(f.sockets[0]!.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.watch", actorIds: [actorA, actorB] },
    { type: "presence.watch", actorIds: [actorA, actorB], refresh: true },
  ]);
  f.connection.watchPresence({ actorIds: [actorA, actorB], refresh: false });
  expect(f.sockets[0]!.sent).toHaveLength(2);
  f.connection.disconnect();
});

const heartbeat = JSON.stringify({
  version: 1,
  type: "heartbeat",
  compatibility: compatibilityPolicy,
});

test("a connected socket that hears nothing is not live and reconnects", () => {
  jest.useFakeTimers();
  const f = fixture();
  f.connection.connect({ organizationId: null });
  f.sockets[0]!.message(ready);
  jest.advanceTimersByTime(realtimeSilenceMs - 1);
  expect(f.sockets[0]!.closed).toBe(false);
  jest.advanceTimersByTime(1);
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries).toHaveLength(1);
});

test("heartbeats keep a quiet connection live and are not emitted", () => {
  jest.useFakeTimers();
  const f = fixture();
  f.connection.connect({ organizationId: null });
  f.sockets[0]!.message(ready);
  const updates = f.updates.length;
  for (let beat = 0; beat < 10; beat++) {
    jest.advanceTimersByTime(20_000);
    f.sockets[0]!.message(heartbeat);
  }
  expect(f.sockets[0]!.closed).toBe(false);
  expect(f.updates).toHaveLength(updates);
});

test("a liveness check after a long sleep reconnects at once", () => {
  jest.useFakeTimers();
  const f = fixture();
  f.connection.connect({ organizationId: null });
  f.sockets[0]!.message(ready);
  // A suspended machine runs no timers; only the clock moves.
  jest.setSystemTime(Date.now() + realtimeSilenceMs);
  f.connection.checkLiveness();
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.retries).toHaveLength(1);
});

test("a liveness check soon after a message keeps the connection", () => {
  jest.useFakeTimers();
  const f = fixture();
  f.connection.connect({ organizationId: null });
  f.sockets[0]!.message(ready);
  jest.setSystemTime(Date.now() + realtimeSilenceMs - 1);
  f.connection.checkLiveness();
  expect(f.sockets[0]!.closed).toBe(false);
});

test("a reconnect resumes from the last cursor received, and a new connect starts without one", () => {
  const f = fixture();
  const stream = "00000000-0000-4000-8000-0000000000aa.0";
  f.connection.connect({ organizationId: "org" });
  const first = f.sockets[0]!;
  first.message(
    JSON.stringify({
      version: 1,
      type: "ready",
      cursor: `${stream}:3`,
      compatibility: compatibilityPolicy,
    }),
  );
  first.message(
    JSON.stringify({
      version: 1,
      type: "change",
      id: "00000000-0000-4000-8000-000000000010",
      organizationId: "org",
      domain: "tasks",
      cursor: `${stream}:4`,
    }),
  );
  first.message(
    JSON.stringify({
      version: 1,
      type: "heartbeat",
      cursor: `${stream}:7`,
      compatibility: compatibilityPolicy,
    }),
  );
  first.end();
  f.retries[0]!.callback();
  const resume = new URL(f.sockets[1]!.url).searchParams.get("resume");
  expect(resume).toBe(`${stream}:7`);
  f.connection.connect({ organizationId: "org" });
  expect(new URL(f.sockets[2]!.url).searchParams.has("resume")).toBe(false);
});

test("views go to every connection, change by change, and again after each reconnect", () => {
  const f = fixture();
  const view = { conversationId: actorA };
  f.connection.connect({ organizationId: "org" });
  // Set before the socket is ready: sent with ready, not before.
  f.connection.setViewing({ views: [view] });
  const first = f.sockets[0]!;
  expect(first.sent).toEqual([]);
  first.message(ready);
  const viewing = (views: unknown[]) => JSON.stringify({ type: "viewing", views });
  expect(first.sent).toEqual([viewing([view])]);
  f.connection.setViewing({ views: [view] });
  f.connection.setViewing({ views: [view, { conversationId: actorA, threadId: actorB }] });
  expect(first.sent).toHaveLength(2);
  first.end();
  f.retries[0]!.callback();
  const second = f.sockets[1]!;
  second.message(ready);
  // The new socket's server knows nothing of the old one: it hears the views again.
  expect(second.sent).toEqual([viewing([view, { conversationId: actorA, threadId: actorB }])]);
  f.connection.setViewing({ views: [] });
  expect(second.sent.at(-1)).toBe(viewing([]));
  // A new workspace starts with nothing held.
  f.connection.setViewing({ views: [view] });
  f.connection.connect({ organizationId: "other" });
  f.sockets[2]!.message(ready);
  expect(f.sockets[2]!.sent).toEqual([]);
});

test("views and watches configured after disconnect are preserved and replayed on the next connect", () => {
  const f = fixture({ presence: true });
  const view = { conversationId: actorA };
  f.connection.connect({ organizationId: "first" });
  f.sockets[0]!.message(ready);
  f.connection.disconnect();
  f.connection.watchPresence({ actorIds: [actorA] });
  f.connection.setViewing({ views: [view] });
  f.connection.connect({ organizationId: "second" });
  f.sockets[1]!.message(ready);
  expect(f.sockets[1]!.sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.watch", actorIds: [actorA] },
    { type: "viewing", views: [view] },
  ]);
  f.connection.disconnect();
});

test("a failed ready replay does not emit ready, advance cursor, or reset reconnect backoff", () => {
  const f = fixture({ presence: true });
  const stream = "00000000-0000-4000-8000-0000000000bb.0";
  f.connection.setPresenceActivity({ activity: "active" });
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.end();
  expect(f.retries.map((retry) => retry.delay)).toEqual([500]);
  f.retries[0]!.callback();
  f.sockets[1]!.failSend = true;
  f.sockets[1]!.message(
    JSON.stringify({
      version: 1,
      type: "ready",
      cursor: `${stream}:5`,
      compatibility: compatibilityPolicy,
    }),
  );
  expect(f.updates.some((event) => event.type === "ready")).toBe(false);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries.map((retry) => retry.delay)).toEqual([500, 1000]);
  f.retries[1]!.callback();
  expect(new URL(f.sockets[2]!.url).searchParams.has("resume")).toBe(false);
  f.connection.disconnect();
});

test("a heartbeat received before ready does not advance the resume cursor", () => {
  const f = fixture();
  const stream = "00000000-0000-4000-8000-0000000000cc.0";
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.message(
    JSON.stringify({
      version: 1,
      type: "heartbeat",
      cursor: `${stream}:9`,
      compatibility: compatibilityPolicy,
    }),
  );
  f.sockets[0]!.end();
  f.retries[0]!.callback();
  expect(new URL(f.sockets[1]!.url).searchParams.has("resume")).toBe(false);
  f.connection.disconnect();
});

test("a transport that delivers ready synchronously during open still connects and monitors silence", () => {
  jest.useFakeTimers();
  const updates: RealtimeUpdate[] = [];
  const sent: string[] = [];
  let closed = false;
  const connection = createRealtimeConnection({
    origin: "https://api.example.test",
    presence: true,
    emit: (event) => updates.push(event),
    open(_url, handlers) {
      handlers.message(ready);
      return {
        send: (text) => sent.push(text),
        close: () => {
          closed = true;
        },
      };
    },
  });
  connection.setPresenceActivity({ activity: "active" });
  connection.connect({ organizationId: "org" });
  expect(updates.at(-1)).toEqual({ type: "status", status: "connected" });
  expect(sent.map((text) => JSON.parse(text))).toEqual([
    { type: "presence.activity", activity: "active" },
  ]);
  jest.advanceTimersByTime(realtimeSilenceMs);
  expect(closed).toBe(true);
  connection.disconnect();
});

test.each(["ready", "connected", "disconnected"])(
  "throwing %s listener preserves recovery",
  (phase) => {
    jest.useFakeTimers();
    let opens = 0;
    let handlers: RealtimeTransportHandlers | undefined;
    const connection = createRealtimeConnection({
      origin: "https://api.example.test",
      emit: (event) => {
        if (opens === 1 && (event.type === "status" ? event.status : event.type) === phase)
          throw new Error("listener boom");
      },
      open(_url, next) {
        opens++;
        handlers = next;
        return { close() {} };
      },
    });
    connection.connect({ organizationId: null });
    if (phase === "disconnected") {
      handlers!.message(ready);
      expect(() => handlers!.end()).toThrow("listener boom");
    } else expect(() => handlers!.message(ready)).toThrow("listener boom");
    jest.advanceTimersByTime(realtimeSilenceMs + 5000);
    expect(opens).toBe(2);
    connection.disconnect();
  },
);

test.each(["open", "ready"])(
  "synchronous change during %s preserves delivery and resume order",
  (during) => {
    jest.useFakeTimers();
    const stream = "00000000-0000-4000-8000-0000000000aa.0";
    const cursors: (string | null)[] = [];
    const events: string[] = [];
    let change: () => void;
    const connection = createRealtimeConnection({
      origin: "https://api.example.test",
      emit: (event) => {
        events.push(event.type);
        if (during === "ready" && event.type === "ready") change();
      },
      open(url, handlers) {
        cursors.push(url.searchParams.get("resume"));
        handlers.message(JSON.stringify({ ...JSON.parse(ready), cursor: `${stream}:3` }));
        change = () =>
          handlers.message(
            JSON.stringify({
              version: 1,
              type: "change",
              id: actorA,
              organizationId: "org",
              domain: "tasks",
              cursor: `${stream}:4`,
            }),
          );
        if (during === "open") change();
        return { close() {} };
      },
    });
    connection.connect({ organizationId: "org" });
    expect(events).toEqual(["status", "ready", "status", "change"]);
    jest.advanceTimersByTime(realtimeSilenceMs + 5000);
    expect(cursors[1]).toBe(`${stream}:4`);
    connection.disconnect();
  },
);
