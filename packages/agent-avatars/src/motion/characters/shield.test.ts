import { bodyRadii, profileAngle } from "../../geometry/bodies.ts";
import { MOTIONS, type MotionSpec } from "../gestures/gestures.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import type { PoseDelta } from "../pose.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { shield } from "./shield.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("shield");

const PARAMS = { x: 0.5, y: -0.5 };
const STEPS = 400;
const sample = (spec: MotionSpec) =>
  Array.from({ length: STEPS + 1 }, (_, i) => spec.delta(i / STEPS, PARAMS));
const distance = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const sampleNearest = (angle: number) => {
  let best = 0;
  for (let i = 1; i < bodyRadii("shield", 0).length; i++)
    if (distance(profileAngle(i), angle) < distance(profileAngle(best), angle)) best = i;
  return best;
};

describe("shield character", () => {
  test("a brace widens the stance and draws the point up; a lowered guard does the opposite", () => {
    const base = bodyRadii("shield", 0);
    const braced = shield.outline!(base, { clock: 0, flex: 1 });
    const lowered = shield.outline!(base, { clock: 0, flex: -1 });
    const flank = sampleNearest(Math.PI / 9);
    const point = sampleNearest(Math.PI / 2);
    const corner = sampleNearest(-Math.PI / 4);
    expect(braced[flank]! / base[flank]!).toBeGreaterThan(1.04);
    expect(braced[point]! / base[point]!).toBeLessThan(0.97);
    expect(lowered[flank]! / base[flank]!).toBeLessThan(0.96);
    expect(lowered[point]! / base[point]!).toBeGreaterThan(1.03);
    // The top corners stand at the outline limit, so even the strongest brace leaves them still.
    expect(
      Math.abs(shield.outline!(base, { clock: 0, flex: 1.5 })[corner]! - base[corner]!),
    ).toBeLessThan(0.005);
  });

  test("a hit rings on the outline instead of wobbling the body like jelly", () => {
    const own = sample(shield.motions!.poke!);
    const flex = own.map((d) => d.flex ?? 0);
    let turns = 0;
    for (let i = 2; i < flex.length; i++)
      if (Math.sign(flex[i]! - flex[i - 1]!) * Math.sign(flex[i - 1]! - flex[i - 2]!) < 0) turns++;
    const squash = (frames: readonly PoseDelta[]) =>
      Math.max(...frames.map((d) => Math.abs(d.squashY ?? 0)));
    expect(turns).toBeGreaterThanOrEqual(6);
    expect(squash(own)).toBeLessThan(squash(sample(MOTIONS.poke)) / 3);
  });

  test("a jump lands once and holds a brace, with no rebound", () => {
    const landed = sample(shield.motions!.jump!).slice(Math.ceil(STEPS * 0.65));
    expect(Math.max(...landed.map((d) => d.hop ?? 0))).toBe(0);
    expect(Math.max(...landed.map((d) => d.flex ?? 0))).toBeGreaterThan(0.4);
  });

  test("happy is a proud lift that never drops back to the floor", () => {
    const happy = shield.moods!.happy!;
    for (let t = 1; t <= 10; t += 0.05) {
      const shared = MOOD_TARGETS.happy(t, createNoise(7), "lively");
      const pose = happy(shared, t, createNoise(7), "lively");
      expect(pose.hop ?? 0).toBeGreaterThan(1.5);
      expect(pose.flex ?? 0).toBeGreaterThan(0);
    }
  });
});
