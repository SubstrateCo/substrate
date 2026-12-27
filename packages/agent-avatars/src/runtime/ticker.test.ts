import { subscribeFrames, webFrameSchedule } from "./ticker.ts";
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
