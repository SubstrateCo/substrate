import { createReturnReconcile } from "./return-reconcile";
import { expect, test } from "bun:test";

function windowAt() {
  let time = 0;
  let reconciles = 0;
  const window = createReturnReconcile(() => reconciles++, { now: () => time });
  return {
    window,
    at: (ms: number) => (time = ms),
    reconciles: () => reconciles,
  };
}

test("switching away and back every two minutes for an hour reads nothing again", () => {
  const f = windowAt();
  for (let minute = 0; minute < 60; minute += 2) {
    f.at(minute * 60_000);
    f.window.leave();
    f.at((minute + 1) * 60_000);
    f.window.back();
  }
  expect(f.reconciles()).toBe(0);
});

test("a window hidden for five minutes or more reconciles once when it returns", () => {
  const f = windowAt();
  f.window.leave();
  f.at(5 * 60_000);
  // Focus and visibility both report the return.
  f.window.back();
  f.window.back();
  expect(f.reconciles()).toBe(1);
});

test("the first moment away counts, not later blur or hide events", () => {
  const f = windowAt();
  f.window.leave();
  f.at(4 * 60_000);
  f.window.leave();
  f.at(5 * 60_000);
  f.window.back();
  expect(f.reconciles()).toBe(1);
});

test("a socket status change reconciles on the next return", () => {
  const f = windowAt();
  f.window.statusChange();
  f.window.leave();
  f.at(1_000);
  f.window.back();
  f.window.leave();
  f.at(2_000);
  f.window.back();
  expect(f.reconciles()).toBe(1);
});
