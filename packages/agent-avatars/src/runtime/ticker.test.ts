import { webFrameSchedule } from "./ticker.ts";
import { expect, test } from "bun:test";

for (const hz of [60, 75, 144]) {
  test(`at ${hz} Hz, keep small avatars at 30 fps, crowds at 15 and large previews at 60`, () => {
    function draws(size: number, running: number) {
      const due = webFrameSchedule(7, () => size);
      let count = 0;
      for (let frame = 1; frame <= hz * 5; frame++) {
        if (due((frame * 1000) / hz, running, frame)) count++;
      }
      return count;
    }
    expect(draws(34, 4)).toBe(150);
    expect(draws(40, 400)).toBe(75);
    expect(draws(134, 1)).toBe(300);
  });
}
