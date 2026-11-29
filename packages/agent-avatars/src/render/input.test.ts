import { MOODS } from "../config/presets.ts";
import { controllerInput } from "./input.ts";
import { expect, test } from "bun:test";

test("reduced motion stops animation without replacing the requested semantic mood", () => {
  for (const mood of MOODS) {
    const input = controllerInput({
      mood,
      body: "circle",
      eyes: "round",
      world: "floor",
      ambient: "off",
      sleepAfter: 0,
      drowsyFor: 0,
      speaking: false,
      level: undefined,
      reducedMotion: true,
    });
    expect(input.mood).toBe(mood);
  }
});
