import { createEventBus } from "./bus";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("subscriptions to the same callback are delivered and disposed independently", async () => {
  const bus = createEventBus<{ changed: string }>();
  const received: string[] = [];
  const handler = async (value: string) => {
    received.push(value);
  };
  const first = bus.on("changed", handler);
  const second = bus.on("changed", handler);
  await bus.emit("changed", "both");
  expect(received).toEqual(["both", "both"]);
  received.length = 0;
  first();
  first();
  await bus.emit("changed", "second");
  expect(received).toEqual(["second"]);
  received.length = 0;
  second();
  await bus.emit("changed", "neither");
  expect(received).toEqual([]);
});

test("listener changes during dispatch apply only to later emissions", async () => {
  const bus = createEventBus<{ changed: string }>();
  const received: string[] = [];
  bus.on("changed", async () => {
    stop();
    bus.on("changed", async (value) => {
      received.push(`new:${value}`);
    });
  });
  const stop = bus.on("changed", async (value) => {
    received.push(`old:${value}`);
  });
  await bus.emit("changed", "one");
  await bus.emit("changed", "two");
  expect(received).toEqual(["old:one", "new:two"]);
});

test("awaits handlers and propagates failures to the emitter", async () => {
  const bus = createEventBus<{ changed: string }>();
  const failure = new Error("reaction failed");
  let continued = false;
  bus.on("changed", async () => {
    await Promise.resolve();
    throw failure;
  });
  bus.on("changed", async () => {
    continued = true;
  });
  await rejects(bus.emit("changed", "value"), (error) => error === failure);
  expect(continued).toBe(false);
});
