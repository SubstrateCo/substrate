import { seededRandom } from "../../config/generate.ts";
import { Attention } from "./attention.ts";
import { expect, test } from "bun:test";

const sample = (attention: Attention, now: number, x = 0.6, y = 0.2) =>
  attention.update({ point: { x, y }, now, hover: false, lastActivity: 0 })!;

test("fixates through small jitter but acquires deliberate retargets immediately", () => {
  const attention = new Attention(seededRandom(1));
  sample(attention, 0);
  for (let now = 10; now < 1000; now += 10) {
    expect(sample(attention, now, 0.6 + Math.sin(now) * 0.01, 0.2).eyes).toEqual({
      x: 0.6,
      y: 0.2,
    });
  }
  expect(sample(attention, 1000, -0.6, -0.3).eyes).toEqual({ x: -0.6, y: -0.3 });
});

test("eyes lead the head by 110ms on acquisition and deliberate retargeting", () => {
  const attention = new Attention(seededRandom(1));
  expect(sample(attention, 0).eyes.x).toBe(0.6);
  expect(sample(attention, 0).head.x).toBe(0);
  expect(sample(attention, 100).head.x).toBe(0);
  expect(sample(attention, 110).head.x).toBe(0.6);
  const retarget = sample(attention, 200, -0.7);
  expect(retarget.eyes.x).toBe(-0.7);
  expect(retarget.head.x).toBe(0.6);
  expect(sample(attention, 300, -0.7).head.x).toBe(0.6);
  expect(sample(attention, 310, -0.7).head.x).toBe(-0.7);
});

test("continuous moving targets and rapid replacements cannot starve head tracking", () => {
  const attention = new Attention(seededRandom(1));
  sample(attention, 0, 0);
  const heads: number[] = [];
  for (let now = 10; now <= 1000; now += 10) {
    heads.push(sample(attention, now, now / 1000).head.x);
  }
  expect(heads[9]).toBe(0);
  expect(heads[19]).toBeGreaterThan(0.1);
  expect(heads[99]).toBeGreaterThan(0.9);
  sample(attention, 1010, -0.9);
  sample(attention, 1040, 0.8);
  sample(attention, 1080, -0.7);
  expect(sample(attention, 1120, -0.7).head.x).toBe(-0.7);
});

test("seeded aversions are sparse, small, brief and return to the latest target", () => {
  const attention = new Attention(seededRandom(9));
  const episodes: { start: number; end: number }[] = [];
  let previous = false;
  for (let now = 0; now <= 25000; now += 10) {
    const pose = sample(attention, now);
    const distance = Math.hypot(pose.eyes.x - 0.6, pose.eyes.y - 0.2);
    expect(distance).toBeLessThan(0.23);
    expect(pose.head.x).toBe(now < 110 ? 0 : 0.6);
    const averted = distance > 0.0001;
    if (averted && !previous) episodes.push({ start: now, end: 0 });
    if (!averted && previous) episodes[episodes.length - 1]!.end = now;
    previous = averted;
  }
  expect(episodes.length).toBeGreaterThanOrEqual(3);
  expect(episodes[0]!.start).toBeGreaterThanOrEqual(3000);
  expect(episodes[0]!.start).toBeLessThanOrEqual(7020);
  for (const [i, episode] of episodes.entries()) {
    if (!episode.end) continue;
    expect(episode.end - episode.start).toBeGreaterThanOrEqual(140);
    expect(episode.end - episode.start).toBeLessThanOrEqual(350);
    if (i > 0) {
      const gap = episode.start - episodes[i - 1]!.end;
      expect(gap).toBeGreaterThanOrEqual(2990);
      expect(gap).toBeLessThanOrEqual(7020);
    }
  }
});

test("retarget, hover and new interaction cancel an aversion promptly", () => {
  for (const cancel of ["target", "hover", "activity", "interaction"] as const) {
    const attention = new Attention(seededRandom(9));
    let now = 0;
    for (; now <= 7100; now += 10) {
      if (Math.abs(sample(attention, now).eyes.x - 0.6) > 0.02) break;
    }
    expect(now).toBeLessThan(7100);
    if (cancel === "interaction") attention.interact(now);
    const pose = attention.update({
      point: cancel === "target" ? { x: -0.5, y: 0.3 } : { x: 0.6, y: 0.2 },
      now,
      hover: cancel === "hover",
      lastActivity: cancel === "activity" ? now : 0,
    })!;
    expect(pose.eyes).toEqual(cancel === "target" ? { x: -0.5, y: 0.3 } : { x: 0.6, y: 0.2 });
    if (cancel === "hover") {
      expect(
        attention.update({
          point: { x: 0.6, y: 0.2 },
          now: now + 8000,
          hover: true,
          lastActivity: 0,
        })!.eyes,
      ).toEqual({ x: 0.6, y: 0.2 });
    }
  }
});

test("loss clears stale intent; reacquisition delays the head without retaining an old target", () => {
  const attention = new Attention(seededRandom(1));
  sample(attention, 0);
  sample(attention, 200);
  expect(attention.update({ point: null, now: 220, hover: false, lastActivity: 0 })).toBeNull();
  expect(attention.active).toBe(false);
  expect(sample(attention, 240, -0.4).head.x).toBe(0);
  expect(sample(attention, 350, -0.4).head.x).toBe(-0.4);
});

test("the same seed and inputs reproduce the full attention trajectory", () => {
  const first = new Attention(seededRandom(17));
  const second = new Attention(seededRandom(17));
  const other = new Attention(seededRandom(18));
  let different = false;
  for (let now = 0; now <= 12000; now += 20) {
    const value = sample(first, now);
    expect(value).toEqual(sample(second, now));
    if (JSON.stringify(value) !== JSON.stringify(sample(other, now))) different = true;
  }
  expect(different).toBe(true);
});
