import { longPressMoved, rowSwipeAxis, rowSwipeCommits, rowSwipeOffset } from "./gestures.ts";
import { describe, expect, test } from "bun:test";

describe("long press", () => {
  test("survives finger jitter up to 10px and cancels beyond it", () => {
    expect(longPressMoved(6, 8)).toBe(false);
    expect(longPressMoved(8, 7)).toBe(true);
  });
});

describe("row swipe", () => {
  test("waits until the finger has moved more than 12px before choosing an axis", () => {
    expect(rowSwipeAxis(12, 0)).toBeUndefined();
    expect(rowSwipeAxis(-5, 12)).toBeUndefined();
  });

  test("locks horizontal only when the move is at least 1.5 times wider than tall", () => {
    expect(rowSwipeAxis(16, 10)).toBe(true);
    expect(rowSwipeAxis(-15, 10)).toBe(false);
    expect(rowSwipeAxis(4, 20)).toBe(false);
  });

  test("caps travel at 120px either way", () => {
    expect(rowSwipeOffset(200)).toBe(120);
    expect(rowSwipeOffset(-300)).toBe(-120);
    expect(rowSwipeOffset(45)).toBe(45);
  });

  test("commits at 80px in either direction", () => {
    expect(rowSwipeCommits(79)).toBe(false);
    expect(rowSwipeCommits(80)).toBe(true);
    expect(rowSwipeCommits(-80)).toBe(true);
  });
});
