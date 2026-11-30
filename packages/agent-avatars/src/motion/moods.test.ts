import { MOOD_TARGETS } from "./moods.ts";
import { createNoise } from "./noise.ts";
import { expect, test } from "bun:test";

test("listening holds a steady head between sparse acknowledgement gestures", () => {
  const noise = createNoise(1);
  const pitches = Array.from(
    { length: 600 },
    (_, i) => MOOD_TARGETS.listening(i / 20, noise).pitch!,
  );
  expect(Math.max(...pitches) - Math.min(...pitches)).toBeLessThan(0.001);
  expect(pitches[0]).toBeCloseTo(0.2);
});
