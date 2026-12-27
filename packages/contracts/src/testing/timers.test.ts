import { advanceTimersAsync } from "./timers.ts";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { rejects } from "node:assert/strict";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test.each([0, -1, NaN, Infinity])(
  "rejects invalid timer step %s before advancing",
  async (stepMs) => {
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 0);
    await rejects(
      advanceTimersAsync(0, stepMs),
      new RangeError("stepMs must be a positive finite number."),
    );
    expect(fired).toBe(false);
  },
);

test("rejects a zero step for a positive duration", async () => {
  await rejects(advanceTimersAsync(1, 0), RangeError);
});

test("drains current jobs and steps through timers scheduled after an await", async () => {
  const events: string[] = [];
  setTimeout(async () => {
    events.push("first");
    await Promise.resolve();
    setTimeout(() => events.push("second"), 1);
  }, 1);
  setTimeout(() => events.push("later"), 3);
  await advanceTimersAsync(2);
  expect(events).toEqual(["first", "second"]);
  await advanceTimersAsync(1, 2);
  expect(events).toEqual(["first", "second", "later"]);
});

test("zero duration drains due timers and their promise jobs", async () => {
  let finished = false;
  setTimeout(async () => {
    await Promise.resolve();
    finished = true;
  }, 0);
  await advanceTimersAsync();
  expect(finished).toBe(true);
});
