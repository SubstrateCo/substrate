import { seededRandom } from "../../config/generate.ts";
import { Blinking } from "./blinking.ts";
import { expect, test } from "bun:test";

const advance = (blink: Blinking, end: number, step = 4) => {
  for (let now = 0; now <= end; now += step) blink.sample(now, true);
};

test("a blink has a fast close, a closed hold, and a slower reopening", () => {
  const blink = new Blinking(() => 0.9, 0, 1000);
  advance(blink, 1000);
  expect(blink.sample(1000, true)).toBe(1);
  expect(blink.sample(1020, true)).toBeCloseTo(0.525, 8);
  expect(blink.sample(1040, true)).toBe(0.05);
  expect(blink.sample(1052, true)).toBe(0.05);
  expect(blink.sample(1065, true)).toBe(0.05);
  expect(blink.sample(1085, true)).toBeLessThan(0.2);
  expect(blink.sample(1112.5, true)).toBeCloseTo(0.525, 8);
  expect(blink.sample(1160, true)).toBe(1);
});

test("even an always-double schedule has exactly two blinks and then a refractory interval", () => {
  const blink = new Blinking(() => 0, 0, 1000);
  const onsets: number[] = [];
  let closing = false;
  for (let now = 0; now <= 12000; now += 4) {
    const value = blink.sample(now, true);
    if (value < 0.99 && !closing) onsets.push(now);
    closing = value < 0.99;
  }
  expect(onsets.length).toBeGreaterThanOrEqual(8);
  for (let i = 1; i < onsets.length; i++) {
    const interval = onsets[i]! - onsets[i - 1]!;
    if (i % 2 === 1) expect(interval).toBe(240);
    else {
      expect(interval).toBeGreaterThanOrEqual(2360);
      expect(interval).toBeLessThanOrEqual(6160);
    }
  }
});

test("single and double clusters obey seeded interval and spacing bounds", () => {
  let singles = 0;
  let doubles = 0;
  for (let seed = 0; seed < 12; seed++) {
    const blink = new Blinking(seededRandom(seed), 0, 1000);
    let previous = -Infinity;
    let size = 0;
    let closing = false;
    for (let now = 0; now <= 60000; now += 4) {
      const value = blink.sample(now, true);
      if (value < 0.99 && !closing) {
        const gap = now - previous;
        if (gap < 1000) {
          size++;
          expect(gap).toBeGreaterThanOrEqual(236);
          expect(gap).toBeLessThanOrEqual(304);
        } else {
          if (size === 1) singles++;
          if (size === 2) doubles++;
          if (Number.isFinite(previous)) {
            expect(gap).toBeGreaterThanOrEqual(2356);
            expect(gap).toBeLessThanOrEqual(6164);
          }
          size = 1;
        }
        expect(size).toBeLessThanOrEqual(2);
        previous = now;
      }
      closing = value < 0.99;
    }
  }
  expect(singles).toBeGreaterThan(20);
  expect(doubles).toBeGreaterThan(5);
});

test("sampling cadence does not change seeded cluster decisions or their absolute timing", () => {
  const fine = new Blinking(seededRandom(17), 0, 1000);
  const sparse = new Blinking(seededRandom(17), 0, 1000);
  const different = new Blinking(seededRandom(18), 0, 1000);
  let separated = false;
  for (let now = 0; now <= 30000; now += 4) {
    const value = fine.sample(now, true);
    if (now % 132 !== 0) continue;
    expect(sparse.sample(now, true)).toBe(value);
    if (different.sample(now, true) !== value) separated = true;
  }
  expect(separated).toBe(true);
});

test("disabling midway through a double cluster cancels the pending second blink", () => {
  const blink = new Blinking(() => 0, 0, 1000);
  advance(blink, 1044);
  expect(blink.sample(1044, true)).toBe(0.05);
  expect(blink.sample(1048, false)).toBe(0.05);
  let previous = 0.05;
  for (let now = 1052; now <= 1600; now += 4) {
    const value = blink.sample(now, false);
    expect(value).toBeGreaterThanOrEqual(previous);
    expect(value - previous).toBeLessThan(0.07);
    if (now >= 1144) expect(value).toBe(1);
    previous = value;
  }
  expect(blink.sample(1604, true)).toBe(1);
  for (let now = 1608; now < 3804; now += 4) expect(blink.sample(now, true)).toBe(1);
  expect(blink.sample(3844, true)).toBe(0.05);
});

test("long gaps discard old clusters instead of catching up or reopening a stale blink", () => {
  const blink = new Blinking(() => 0, 0, 1000);
  advance(blink, 1044);
  expect(blink.sample(1044, true)).toBe(0.05);
  expect(blink.sample(100000, true)).toBe(1);
  for (let now = 100004; now < 102200; now += 4) expect(blink.sample(now, true)).toBe(1);
  expect(blink.sample(102240, true)).toBe(0.05);
});

test("disable/re-enable handoff retains each displayed blink phase and completes its release", () => {
  for (const at of [1016, 1052, 1112]) {
    const blink = new Blinking(() => 0, 0, 1000);
    advance(blink, at);
    const displayed = blink.sample(at, true);
    expect(displayed).toBeLessThan(1);
    expect(blink.sample(at, false)).toBe(displayed);
    let previous = displayed;
    for (let now = at + 4; now <= at + 100; now += 4) {
      const value = blink.sample(now, now >= at + 20);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value - previous).toBeLessThan(0.07);
      previous = value;
    }
    expect(previous).toBe(1);
    for (let now = at + 104; now <= 2200; now += 4) expect(blink.sample(now, true)).toBe(1);
  }
});

test("a new disable command after a long gap releases the last displayed closure", () => {
  const blink = new Blinking(() => 0, 0, 1000);
  advance(blink, 1044);
  expect(blink.sample(1044, true)).toBe(0.05);
  expect(blink.sample(100000, false)).toBe(0.05);
  expect(blink.sample(100095, false)).toBe(1);
});
