import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";
import { realtimeSilenceMs, type RealtimeUpdate } from "@substrate/contracts/realtime";

import { createBrowserRealtime, type BrowserRealtimeSocket } from "./browser";
import { createCompatibilityController } from "@/api/compatibility/controller";
import { afterEach, expect, jest, test } from "bun:test";

const ready = JSON.stringify({ version: 1, type: "ready", compatibility: compatibilityPolicy });

function fixture() {
  const compatibility = createCompatibilityController(
    Object.assign(async () => Response.json(compatibilityPolicy), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
  const sockets: (BrowserRealtimeSocket & { closed: boolean })[] = [];
  const urls: string[] = [];
  const updates: RealtimeUpdate[] = [];
  const retries: { callback: () => void; delay: number }[] = [];
  let wakeCheck: (() => void) | undefined;
  const api = createBrowserRealtime({
    compatibilityController: compatibility,
    watchWake: (check) => {
      wakeCheck = check;
      return () => {
        wakeCheck = undefined;
      };
    },
    origin: "https://app.example.test",
    createSocket: (url) => {
      urls.push(url.href);
      const socket = {
        onmessage: null,
        onclose: null,
        onerror: null,
        closed: false,
        send() {},
        close() {
          socket.closed = true;
        },
      };
      sockets.push(socket);
      return socket;
    },
    random: () => 0,
    schedule: (callback, delay) => {
      retries.push({ callback, delay });
      return setTimeout(() => {}, 0);
    },
  });
  api.onEvent((event) => updates.push(event));
  const message = (data: string | ArrayBuffer) =>
    sockets.at(-1)!.onmessage?.(new MessageEvent("message", { data }));
  const close = (code: number) => sockets.at(-1)!.onclose?.(new CloseEvent("close", { code }));
  return {
    api,
    sockets,
    urls,
    updates,
    retries,
    message,
    close,
    wake: () => wakeCheck?.(),
    watchingWake: () => wakeCheck !== undefined,
    compatibility,
  };
}

afterEach(() => {
  jest.useRealTimers();
});

test("an incompatible ready frame stops reconnects without declaring the session forbidden", async () => {
  const f = fixture();
  await f.compatibility.check();
  await f.api.connect({ organizationId: "org" });
  f.message(
    JSON.stringify({
      version: 1,
      type: "ready",
      compatibility: { supportedProtocols: [apiProtocol + 1] },
    }),
  );
  expect(f.compatibility.getSnapshot().status).toBe("incompatible");
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.retries).toHaveLength(0);
  expect(f.updates.some((event) => event.type === "status" && event.status === "forbidden")).toBe(
    false,
  );
  await f.compatibility.check();
  expect(f.sockets).toHaveLength(1);
  await f.compatibility.check(true);
  expect(f.sockets).toHaveLength(2);
  await f.api.disconnect();
});

test("readiness without policy rechecks bootstrap without revoking auth or retrying the socket", async () => {
  const f = fixture();
  await f.compatibility.check();
  await f.api.connect({ organizationId: "org" });
  f.message(JSON.stringify({ version: 1, type: "ready" }));
  await f.compatibility.check();
  expect(f.compatibility.getSnapshot().status).toBe("compatible");
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.sockets).toHaveLength(1);
  expect(f.retries).toHaveLength(0);
  expect(f.updates.some((event) => event.type === "status" && event.status === "forbidden")).toBe(
    false,
  );
  await f.api.disconnect();
});

test("connects to the same-origin realtime endpoint and delivers text frames", async () => {
  const f = fixture();
  await f.api.connect({ organizationId: "org" });
  expect(f.urls).toEqual([
    `wss://app.example.test/api/v1/realtime?apiProtocol=${apiProtocol}&organizationId=org&presence=1`,
  ]);
  f.message(ready);
  expect(f.updates.slice(-2)).toEqual([
    { version: 1, type: "ready", compatibility: compatibilityPolicy },
    { type: "status", status: "connected" },
  ]);
  await f.api.disconnect();
  expect(f.sockets[0]!.closed).toBe(true);
});

test("drops frames over 64 KB and non-text frames", async () => {
  const f = fixture();
  await f.api.connect({ organizationId: null });
  f.message(ready.padEnd(64 * 1024 + 1, " "));
  f.message(new TextEncoder().encode(ready).buffer);
  expect(f.updates).toEqual([{ type: "status", status: "connecting" }]);
  f.message(ready.padEnd(64 * 1024, " "));
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connected" });
});

test.each([1008, 4401, 4403])("close code %i is forbidden", async (code) => {
  const f = fixture();
  await f.api.connect({ organizationId: "org" });
  f.close(code);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "forbidden" });
  expect(f.retries).toHaveLength(0);
});

test("other close codes retry", async () => {
  const f = fixture();
  await f.api.connect({ organizationId: "org" });
  f.close(1006);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.retries).toHaveLength(1);
});

test("a socket error closes the socket and leaves retry policy to the close event", async () => {
  const f = fixture();
  await f.api.connect({ organizationId: "org" });
  f.sockets[0]!.onerror?.(new Event("error"));
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connecting" });
  expect(f.retries).toHaveLength(0);
});

test("events reach every subscribed listener until it unsubscribes", async () => {
  const f = fixture();
  const second: RealtimeUpdate[] = [];
  const unsubscribe = f.api.onEvent((event) => second.push(event));
  await f.api.connect({ organizationId: "org" });
  expect(second).toEqual([{ type: "status", status: "connecting" }]);
  unsubscribe();
  f.message(ready);
  expect(second).toHaveLength(1);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "connected" });
});

test("a socket that is not ready within 10 seconds is closed", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.api.connect({ organizationId: "org" });
  jest.advanceTimersByTime(9_999);
  expect(f.sockets[0]!.closed).toBe(false);
  jest.advanceTimersByTime(1);
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.retries).toHaveLength(1);
});

test("when the page shows again after a silent sleep, the socket is replaced", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.api.connect({ organizationId: "org" });
  f.message(ready);
  jest.setSystemTime(Date.now() + realtimeSilenceMs);
  f.wake();
  expect(f.sockets[0]!.closed).toBe(true);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  await f.api.disconnect();
  expect(f.watchingWake()).toBe(false);
});

test("resuming after connecting while incompatible registers page wake liveness checks", async () => {
  jest.useFakeTimers();
  const f = fixture();
  f.compatibility.block({ supportedProtocols: [apiProtocol + 1] });
  await f.api.connect({ organizationId: "org" });
  expect(f.sockets).toHaveLength(0);
  await f.compatibility.check(true);
  expect(f.sockets).toHaveLength(1);
  expect(f.watchingWake()).toBe(true);
  f.message(ready);
  jest.setSystemTime(Date.now() + realtimeSilenceMs);
  f.wake();
  expect(f.sockets[0]!.closed).toBe(true);
  await f.api.disconnect();
});

test("disconnect clears paused state so a later compatible policy update does not reconnect a live socket", async () => {
  const policy = { supportedProtocols: [apiProtocol] };
  const compatibility = createCompatibilityController(
    Object.assign(
      async () => Response.json({ supportedProtocols: [...policy.supportedProtocols] }),
      {
        preconnect: globalThis.fetch.preconnect,
      },
    ),
  );
  const sockets: (BrowserRealtimeSocket & { closed: boolean })[] = [];
  const api = createBrowserRealtime({
    compatibilityController: compatibility,
    watchWake: () => () => {},
    origin: "https://app.example.test",
    createSocket: () => {
      const socket = {
        onmessage: null,
        onclose: null,
        onerror: null,
        closed: false,
        send() {},
        close() {
          socket.closed = true;
        },
      };
      sockets.push(socket);
      return socket;
    },
  });
  await compatibility.check();
  await api.connect({ organizationId: "org" });
  sockets[0]!.onmessage?.(
    new MessageEvent("message", {
      data: JSON.stringify({
        version: 1,
        type: "ready",
        compatibility: { supportedProtocols: [apiProtocol + 1] },
      }),
    }),
  );
  expect(compatibility.getSnapshot().status).toBe("incompatible");
  await api.disconnect();
  await compatibility.check(true);
  expect(compatibility.getSnapshot().status).toBe("compatible");
  await api.connect({ organizationId: "org" });
  expect(sockets).toHaveLength(2);
  sockets[1]!.onmessage?.(new MessageEvent("message", { data: ready }));
  policy.supportedProtocols.push(apiProtocol + 1);
  await compatibility.check();
  expect(sockets).toHaveLength(2);
  expect(sockets[1]!.closed).toBe(false);
  await api.disconnect();
});

test("an incompatible ready frame emits disconnected once", async () => {
  const f = fixture();
  await f.compatibility.check();
  await f.api.connect({ organizationId: "org" });
  f.message(
    JSON.stringify({
      version: 1,
      type: "ready",
      compatibility: { supportedProtocols: [apiProtocol + 1] },
    }),
  );
  expect(f.updates).toEqual([
    { type: "status", status: "connecting" },
    { type: "status", status: "disconnected" },
  ]);
  await f.api.disconnect();
});
