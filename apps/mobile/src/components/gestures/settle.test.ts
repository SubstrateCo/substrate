import { settleCloses, settleDuration } from "./settle";
import { describe, expect, test } from "bun:test";

describe("settleCloses", () => {
  test("a fast flick toward closed closes even after a short drag", () => {
    expect(settleCloses(20, 320, 900)).toBe(true);
  });

  test("a fast flick back open keeps the surface open even after a long drag", () => {
    expect(settleCloses(250, 320, -900)).toBe(false);
  });

  test("a slow release closes only past 35% of the width", () => {
    expect(settleCloses(110, 320, 100)).toBe(false);
    expect(settleCloses(115, 320, 100)).toBe(true);
  });
});

describe("settleDuration", () => {
  test("a resting finger takes the full contract duration", () => {
    expect(settleDuration(200, 0, 150)).toBe(150);
  });

  test("a fast flick finishes at the finger's own speed", () => {
    expect(settleDuration(200, 2000, 150)).toBe(100);
  });

  test("never exceeds the contract duration or drops below 80ms", () => {
    expect(settleDuration(300, 600, 150)).toBe(150);
    expect(settleDuration(10, 5000, 150)).toBe(80);
  });
});
