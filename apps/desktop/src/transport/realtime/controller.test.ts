import {
  apiProtocol,
  apiProtocolHeader,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";
import { desktopOrigin } from "@substrate/contracts/desktop/links";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { createRealtimeController } from "./controller.ts";
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";

const ready = () =>
  Buffer.from(
    JSON.stringify({
      version: 1,
      type: "ready",
      compatibility: { supportedProtocols: [apiProtocol] },
    }),
    "utf8",
  );

function fixture() {
  const sockets: (EventEmitter & { terminated: boolean; closeCodes: number[] })[] = [];
  const updates: RealtimeUpdate[] = [];
  const retries: { callback: () => void; delay: number }[] = [];
  const requests: { url: URL; headers: Record<string, string> }[] = [];
  const incompatible: CompatibilityPolicy[] = [];
  const unknown = { count: 0 };
  const controller = createRealtimeController({
    backend: "https://api.example.test",
    getCookie: () => "private-cookie",
    emit: (event) => updates.push(event),
    random: () => 1,
    onIncompatible: (policy) => {
      incompatible.push(policy);
    },
    onHandshakeIncompatible: () => {
      unknown.count++;
    },
    createSocket: (url, headers) => {
      requests.push({ url, headers });
      const socket = Object.assign(new EventEmitter(), {
        terminated: false,
        closeCodes: new Array<number>(),
        close(code: number) {
          socket.closeCodes.push(code);
        },
        send() {},
        terminate() {
          socket.terminated = true;
        },
      });
      sockets.push(socket);
      return socket;
    },
    schedule: (callback, delay) => {
      retries.push({ callback, delay });
      return setTimeout(() => {}, 0);
    },
  });
  return { controller, sockets, updates, retries, requests, incompatible, unknown };
}

test("connects with the session cookie and desktop origin and decodes Buffer frames", () => {
  const f = fixture();
  f.controller.connect({ organizationId: null });
  expect(f.requests[0]?.url.searchParams.get("apiProtocol")).toBe(String(apiProtocol));
  expect(f.requests[0]?.url.searchParams.get("presence")).toBe("1");
  expect(f.requests[0]?.headers).toEqual({
    Cookie: "private-cookie",
    Origin: desktopOrigin,
    [apiProtocolHeader]: String(apiProtocol),
  });
  f.sockets[0]!.emit("message", ready());
  expect(f.updates.slice(-2)).toEqual([
    { version: 1, type: "ready", compatibility: { supportedProtocols: [apiProtocol] } },
    { type: "status", status: "connected" },
  ]);
  f.controller.disconnect();
  expect(f.sockets[0]!.closeCodes).toEqual([1000]);
});

test("releasing hidden workspace watches keeps agent work and notification hints live", () => {
  const f = fixture();
  const organizationId = "org";
  f.controller.connect({ organizationId });
  const socket = f.sockets[0]!;
  socket.emit("message", ready());
  f.controller.watchPresence({ actorIds: [crypto.randomUUID()] });
  f.controller.watchPresence({ actorIds: [] });
  const hints = (["agent-work", "notifications"] as const).map<RealtimeUpdate>((domain) => ({
    type: "change",
    version: 1,
    organizationId,
    domain,
    id: crypto.randomUUID(),
  }));
  for (const hint of hints) socket.emit("message", Buffer.from(JSON.stringify(hint)));
  expect(f.updates.slice(-2)).toEqual(hints);
  f.controller.disconnect();
});

test("a 409 handshake requests a policy check without forbidden status or socket retries", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit("unexpected-response", {}, { statusCode: 409, resume() {} });
  expect(f.unknown.count).toBe(1);
  expect(f.retries).toHaveLength(0);
  expect(f.updates.some((event) => event.type === "status" && event.status === "forbidden")).toBe(
    false,
  );
  expect(f.sockets[0]!.terminated).toBe(true);
});

test("a stale socket's rejected handshake cannot invalidate a newer connection", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "old" });
  f.controller.connect({ organizationId: "new" });
  f.sockets[0]!.emit("unexpected-response", {}, { statusCode: 409, resume() {} });
  expect(f.unknown.count).toBe(0);
  expect(f.sockets[1]!.terminated).toBe(false);
  f.controller.disconnect();
});

test("missing compatibility metadata suspends native realtime and requests a policy check", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit("message", Buffer.from(JSON.stringify({ version: 1, type: "ready" })));
  expect(f.unknown.count).toBe(1);
  expect(f.sockets[0]!.terminated).toBe(true);
  expect(f.retries).toHaveLength(0);
});

test("background heartbeat policy changes propagate through the native compatibility callback", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        version: 1,
        type: "heartbeat",
        compatibility: { supportedProtocols: [apiProtocol + 1] },
      }),
    ),
  );
  expect(f.incompatible).toEqual([{ supportedProtocols: [apiProtocol + 1] }]);
  expect(f.sockets[0]!.terminated).toBe(true);
  expect(f.retries).toHaveLength(0);
});

test.each([401, 403])(
  "an unexpected %i upgrade response is forbidden and terminates the socket",
  (statusCode) => {
    const f = fixture();
    f.controller.connect({ organizationId: "org" });
    let resumed = false;
    f.sockets[0]!.emit(
      "unexpected-response",
      {},
      {
        statusCode,
        resume() {
          resumed = true;
        },
      },
    );
    expect(resumed).toBe(true);
    expect(f.sockets[0]!.terminated).toBe(true);
    expect(f.updates.at(-1)).toEqual({ type: "status", status: "forbidden" });
    expect(f.retries).toHaveLength(0);
  },
);

test("other unexpected upgrade responses retry", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit("unexpected-response", {}, { statusCode: 502, resume() {} });
  expect(f.sockets[0]!.terminated).toBe(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries).toHaveLength(1);
});

test.each([1008, 4401, 4403])("close code %i is forbidden", (code) => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit("close", code);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "forbidden" });
  expect(f.retries).toHaveLength(0);
});

test("other close codes retry", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit("close", 1006);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries).toHaveLength(1);
});

test("a socket error ends the connection and terminates the socket", () => {
  const f = fixture();
  f.controller.connect({ organizationId: "org" });
  f.sockets[0]!.emit("error", new Error("reset"));
  expect(f.sockets[0]!.terminated).toBe(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries).toHaveLength(1);
});
