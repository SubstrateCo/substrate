import { subscribeFrames, syncFrameSchedule, webFrameSchedule } from "./ticker.ts";
import { expect, test } from "bun:test";

for (const hz of [60, 75, 144]) {
  test(`at ${hz} Hz, keep small avatars at 30 fps, crowds at 15 and large previews at 60`, () => {
    function draws(size: number, running: number) {
      const due = webFrameSchedule(7, () => size);
      let count = 0;
      for (let frame = 1; frame <= hz * 5; frame++) {
        if (due((frame * 1000) / hz, running)) count++;
      }
      return count;
    }
    expect(draws(34, 4)).toBe(150);
    expect(draws(40, 400)).toBe(75);
    expect(draws(134, 1)).toBe(300);
  });
}

test.each(["due", "read", "write"])("a throwing %s does not stop other frame tasks", (phase) => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const request = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => {
    frames.delete(key);
  };
  function fail() {
    throw new Error("frame failed");
  }
  let writes = 0;
  const stop = subscribeFrames({ due: () => true, write: () => {}, [phase]: fail });
  const remove = subscribeFrames({
    due: () => true,
    write: () => {
      writes++;
    },
  });
  try {
    expect(() => frames.get(1)!(1)).toThrow("frame failed");
    stop();
    frames.get(2)!(2);
    expect(writes).toBe(2);
  } finally {
    stop();
    remove();
    globalThis.requestAnimationFrame = request;
    globalThis.cancelAnimationFrame = cancel;
  }
});

test("skips per-avatar schedule checks on idle 144 Hz ticks while preserving cadence and dynamic resize", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const request = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => {
    frames.delete(key);
  };

  let sizeCalls = 0;
  let totalWrites = 0;
  let idleTicks = 0;
  let steadyIdleSizeCalls = 0;
  const sizes = Array.from({ length: 100 }, () => 32);
  const tasks = sizes.map((_, i) => ({
    due: webFrameSchedule(i, () => {
      sizeCalls++;
      return sizes[i]!;
    }),
    write: () => {
      totalWrites++;
    },
  }));
  const stops = tasks.map((task) => subscribeFrames(task));
  try {
    // Tick 1 moves newly subscribed tasks into their steady-state buckets.
    frames.get(id)!(1000 / 144);
    totalWrites = 0;
    sizeCalls = 0;
    for (let tick = 2; tick <= 145; tick++) {
      const writesBefore = totalWrites;
      const sizeBefore = sizeCalls;
      frames.get(id)!((tick * 1000) / 144);
      if (totalWrites === writesBefore) {
        idleTicks++;
        steadyIdleSizeCalls += sizeCalls - sizeBefore;
      }
    }
    expect(idleTicks).toBeGreaterThan(100);
    expect(steadyIdleSizeCalls).toBe(0);
    expect(totalWrites).toBe(1500);

    // Resizing one avatar above the large threshold immediately promotes it to 60 fps.
    sizes[0] = 128;
    syncFrameSchedule(tasks[0]!);
    let largeWrites = 0;
    tasks[0]!.write = () => {
      largeWrites++;
    };
    for (let tick = 146; tick <= 289; tick++) {
      frames.get(id)!((tick * 1000) / 144);
    }
    expect(largeWrites).toBe(60);
  } finally {
    for (const stop of stops) stop();
    globalThis.requestAnimationFrame = request;
    globalThis.cancelAnimationFrame = cancel;
  }
});
