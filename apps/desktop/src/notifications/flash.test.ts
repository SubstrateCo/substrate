import { flashNotification } from "./flash.ts";
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";

test("ten alerts keep one focus listener and only idle-mode alerts read system idle time", () => {
  const flashes: boolean[] = [];
  const frame = Object.assign(new EventEmitter(), {
    flashFrame: (flag: boolean) => flashes.push(flag),
  });
  let reads = 0;
  const power = { getSystemIdleTime: () => 8 + ++reads };
  flashNotification(frame, "never", power);
  for (let i = 0; i < 10; i++) flashNotification(frame, "always", power);
  expect(frame.listenerCount("focus")).toBe(1);
  expect(reads).toBe(0);
  frame.emit("focus");
  expect(flashes).toEqual([...Array(10).fill(true), false]);
  flashNotification(frame, "idle", power);
  expect(frame.listenerCount("focus")).toBe(0);
  flashNotification(frame, "idle", power);
  frame.emit("focus");
  expect(flashes.slice(11)).toEqual([true, false]);
  expect(reads).toBe(2);
});
