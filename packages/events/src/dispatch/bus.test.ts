import { createEventBus } from "./bus";
import { expect, test } from "bun:test";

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
  const thrown = await bus.emit("changed", "value").catch((error: Error) => error);
  expect(thrown).toBe(failure);
  expect(continued).toBe(false);
});
