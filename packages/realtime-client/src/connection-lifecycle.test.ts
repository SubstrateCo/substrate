import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";
import { realtimeSilenceMs, type RealtimeUpdate } from "@substrate/contracts/realtime";

import { makeRealtimeConnection, type RealtimeTransportHandlers } from "./connection.ts";
import { expect, test } from "bun:test";
import { Effect, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";

const ready = JSON.stringify({ version: 1, type: "ready", compatibility: compatibilityPolicy });

async function fixture({ failClose = false } = {}) {
  const runtime = ManagedRuntime.make(TestClock.layer());
  await runtime.runPromise(TestClock.setTime(0));
  const clock = await runtime.runPromise(TestClock.testClockWith(Effect.succeed));
  const sockets: (RealtimeTransportHandlers & { url: URL; closes: number })[] = [];
  const updates: RealtimeUpdate[] = [];
  const connection = runtime.runSync(
    makeRealtimeConnection({
      origin: "https://api.example.test",
      handshakeTimeout: 10_000,
      random: () => 1,
      emit: (event) => updates.push(event),
      open(url, handlers) {
        const socket = { ...handlers, url, closes: 0 };
        sockets.push(socket);
        return {
          close() {
            socket.closes++;
            // Some adapters report close synchronously, including during cleanup.
            handlers.end();
            if (failClose) throw new Error("close failed");
          },
        };
      },
    }),
  );
  return {
    connection,
    sockets,
    updates,
    advance: (ms: number) => runtime.runPromise(TestClock.adjust(ms)),
    pending: () => clock.stateUnsafe().sleeps.map(([at]) => at),
    async [Symbol.asyncDispose]() {
      connection.disconnect();
      await runtime.dispose();
    },
  };
}

test("disconnect cancels a sleeping retry rather than just ignoring its callback", async () => {
  await using f = await fixture();
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.end();
  expect(f.pending()).toEqual([500]);
  await f.advance(499);
  expect(f.sockets).toHaveLength(1);
  f.connection.disconnect();
  expect(f.pending()).toEqual([]);
  await f.advance(60_000);
  expect(f.sockets).toHaveLength(1);
  expect(f.sockets[0]!.closes).toBe(1);
});

test("handshake and silence deadlines release each attempt once and retry on the same clock", async () => {
  await using f = await fixture();
  f.connection.connect({ organizationId: "org" });
  await f.advance(10_000);
  expect(f.sockets[0]!.closes).toBe(1);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.pending()).toEqual([10_500]);
  await f.advance(500);
  f.sockets[1]!.message(ready);
  // Ready cancels the handshake deadline; only the silence deadline remains.
  expect(f.pending()).toEqual([10_500 + realtimeSilenceMs]);
  await f.advance(realtimeSilenceMs - 1);
  expect(f.sockets[1]!.closes).toBe(0);
  await f.advance(1);
  expect(f.sockets[1]!.closes).toBe(1);
  expect(f.updates.at(-1)).toEqual({ type: "status", status: "disconnected" });
  expect(f.pending()).toEqual([11_000 + realtimeSilenceMs]);
  f.connection.disconnect();
  expect(f.pending()).toEqual([]);
});

test("switching workspace cancels the old silence deadline and fences its socket", async () => {
  await using f = await fixture();
  f.connection.connect({ organizationId: "first" });
  const first = f.sockets[0]!;
  first.message(ready);
  await f.advance(1000);
  f.connection.connect({ organizationId: "second" });
  const second = f.sockets[1]!;
  second.message(ready);
  expect(first.closes).toBe(1);
  expect(first.isCurrent()).toBe(false);
  expect(second.url.searchParams.get("organizationId")).toBe("second");
  expect(f.pending()).toEqual([1000 + realtimeSilenceMs]);
  const updates = f.updates.length;
  first.message(ready);
  first.end(true);
  await f.advance(realtimeSilenceMs - 1000);
  expect(second.closes).toBe(0);
  expect(f.updates).toHaveLength(updates);
  f.connection.disconnect();
  expect(second.closes).toBe(1);
  expect(f.pending()).toEqual([]);
});

test("liveness checks during recovery cannot carry an old deadline into the next attempt", async () => {
  await using f = await fixture();
  f.connection.connect({ organizationId: "org" });
  f.sockets[0]!.message(ready);
  await f.advance(1000);
  f.sockets[0]!.end();
  f.connection.checkLiveness();
  expect(f.pending()).toEqual([1500]);
  await f.advance(500);
  const next = f.sockets[1]!;
  f.connection.checkLiveness();
  expect(f.pending()).toEqual([11_500]);
  next.message(ready);
  await f.advance(1000);
  next.message(ready);
  f.connection.checkLiveness();
  expect(f.pending()).toEqual([1500 + realtimeSilenceMs]);
  await f.advance(realtimeSilenceMs - 1000);
  expect(next.closes).toBe(0);
  expect(f.pending()).toEqual([2500 + realtimeSilenceMs]);
  await f.advance(1000);
  expect(next.closes).toBe(1);
  expect(f.pending()).toEqual([3000 + realtimeSilenceMs]);
});

test.each(["forbidden", "incompatible", "unknown"] as const)(
  "%s stops release all deadlines and never restart the connection",
  async (reason) => {
    await using f = await fixture();
    f.connection.connect({ organizationId: "org" });
    const socket = f.sockets[0]!;
    socket.message(ready);
    if (reason === "forbidden") socket.end(true);
    else
      socket.message(
        JSON.stringify({
          version: 1,
          type: "heartbeat",
          compatibility:
            reason === "incompatible" ? { supportedProtocols: [apiProtocol + 1] } : undefined,
        }),
      );
    expect(socket.closes).toBe(1);
    expect(socket.isCurrent()).toBe(false);
    expect(f.updates.at(-1)).toEqual({
      type: "status",
      status: reason === "forbidden" ? "forbidden" : "disconnected",
    });
    expect(f.pending()).toEqual([]);
    await f.advance(60_000);
    expect(f.sockets).toHaveLength(1);
  },
);

test("a throwing transport close cannot prevent retry or leak the old deadlines", async () => {
  await using f = await fixture({ failClose: true });
  f.connection.connect({ organizationId: "org" });
  expect(() => f.sockets[0]!.end()).not.toThrow();
  expect(f.sockets[0]!.closes).toBe(1);
  expect(f.pending()).toEqual([500]);
  await f.advance(500);
  expect(f.sockets).toHaveLength(2);
  expect(f.pending()).toEqual([10_500]);
  f.connection.disconnect();
  expect(f.sockets[1]!.closes).toBe(1);
  expect(f.pending()).toEqual([]);
});
