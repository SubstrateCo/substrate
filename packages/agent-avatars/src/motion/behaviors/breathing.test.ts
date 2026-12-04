import { hashSeed, seededRandom } from "../../config/generate.ts";
import { MOODS } from "../../config/presets.ts";
import { Breathing } from "./breathing.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { NEUTRAL_POSE } from "../pose.ts";
import { expect, test } from "bun:test";

const breathing = (seed: number, start = 0) =>
  new Breathing(seededRandom(hashSeed(`${seed}:breathing`)), start);

test("seeded breath repeats exactly while different avatars have distinct trajectories", () => {
  const first = breathing(5);
  const second = breathing(5);
  const other = breathing(6);
  let separation = 0;
  for (const now of [0, 17, 305, 1999, 4110, 13111, 60000]) {
    expect(first.sample(now)).toBe(second.sample(now));
    separation = Math.max(separation, Math.abs(first.sample(now) - other.sample(now)));
  }
  expect(separation).toBeGreaterThan(0.005);
});

test("the breath clock uses elapsed avatar time, not sampling history or frame steps", () => {
  const regular = breathing(7);
  const irregular = breathing(7);
  const shifted = breathing(7, 10000);
  for (let now = 0; now <= 5000; now += 16) regular.sample(now);
  for (const now of [0, 17, 300, 511, 4000, 9000, 1001, 5000]) {
    expect(irregular.sample(now)).toBe(regular.sample(now));
    expect(shifted.sample(now + 10000)).toBe(regular.sample(now));
  }
});

test("quiet and sleepy amplitudes stay small, with smooth frame-to-frame targets", () => {
  for (let seed = 0; seed < 12; seed++) {
    const breath = breathing(seed);
    for (let now = 0; now < 60000; now += 113) {
      expect(Math.abs(breath.sample(now))).toBeLessThan(0.013);
      expect(Math.abs(breath.sample(now + 16) - breath.sample(now))).toBeLessThan(0.0005);
      const sleepy = { ...NEUTRAL_POSE };
      breath.apply(sleepy, now, 2.5);
      expect(Math.abs(sleepy.squashY - 1)).toBeLessThan(0.033);
      expect(Math.abs(sleepy.squashX - 1)).toBeLessThan(0.02);
    }
  }
});

test("slow modulation varies breath size and period without abrupt cycle changes", () => {
  const breath = breathing(9);
  const peaks: number[] = [];
  const crossings: number[] = [];
  let peak = 0;
  let previous = breath.sample(0);
  for (let now = 20; now <= 90000; now += 20) {
    const value = breath.sample(now);
    peak = Math.max(peak, value);
    if (value > 0 && previous <= 0) {
      crossings.push(now);
      if (crossings.length > 1) peaks.push(peak);
      peak = 0;
    }
    previous = value;
  }
  const periods = crossings.slice(1).map((time, i) => time - crossings[i]!);
  expect(Math.min(...periods)).toBeGreaterThan(3500);
  expect(Math.max(...periods)).toBeLessThan(5100);
  expect(Math.max(...periods) - Math.min(...periods)).toBeGreaterThan(20);
  expect(Math.max(...peaks) - Math.min(...peaks)).toBeGreaterThan(0.0005);
});

test("mood-local time changes cannot restart the breathing target or replace emotional posture", () => {
  const breath = breathing(11);
  for (const now of [333, 1900, 4707, 11111]) {
    for (const mood of MOODS) {
      const base = { ...NEUTRAL_POSE, ...MOOD_TARGETS[mood](0.6, createNoise(1)) };
      const target = { ...base };
      breath.apply(target, now, 1);
      expect(target.squashY - base.squashY).toBeCloseTo(breath.sample(now), 12);
      expect(target.squashX - base.squashX).toBeCloseTo(-breath.sample(now) * 0.6, 12);
      expect(target.hop).toBe(base.hop);
      expect(target.scale).toBe(base.scale);
      expect(target.pitch).toBe(base.pitch);
    }
  }
});

test("breathing samples draw no randomness after construction", () => {
  const random = seededRandom(5);
  let initialized = false;
  const breath = new Breathing(() => {
    if (initialized) throw new Error("breathing drew per-frame randomness");
    return random();
  }, 0);
  initialized = true;
  for (const now of [0, 17, 1100, 30000, 30100]) {
    expect(Math.abs(breath.sample(now))).toBeLessThan(0.013);
  }
});
