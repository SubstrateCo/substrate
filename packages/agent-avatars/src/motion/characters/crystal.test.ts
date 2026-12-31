import { bodyGeometry, profileAngle } from "../../geometry/bodies.ts";
import { MOTIONS } from "../gestures/gestures.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { crystal } from "./crystal.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("crystal");

const TOP = 54;
const BOTTOM = 18;
const point = (radii: readonly number[], i: number) => [
  (radii[i] ?? 0) * Math.cos(profileAngle(i)),
  (radii[i] ?? 0) * Math.sin(profileAngle(i)),
];

describe("crystal", () => {
  const base = bodyGeometry("crystal").radii;
  const grown = crystal.outline!(base, { clock: 0, flex: 1 });

  test("flex grows only the top point, with straight facets, so the gem still stands on its bottom point", () => {
    expect(grown[TOP]).toBeGreaterThan((base[TOP] ?? 0) + 0.1);
    for (const i of [0, 9, BOTTOM, 27, 36]) expect(grown[i]).toBeCloseTo(base[i] ?? 0, 6);
    // Every grown point of the upper right facet lies on the line from the shoulder to the apex.
    const [, ay = 0] = point(grown, TOP);
    for (const i of [57, 60, 63]) {
      const [x = 0, y = 0] = point(grown, i);
      expect(y).toBeCloseTo(ay + ((-0.38 - ay) * x) / 0.65, 6);
    }
  });

  test("a poke rings like struck glass: fast, small, gone within a third of a second", () => {
    const poke = crystal.motions!.poke!;
    const roll = (seconds: number) => poke.delta(seconds / poke.duration, { x: 0, y: 0 }).roll ?? 0;
    let crossings = 0;
    let largest = 0;
    for (let s = 0.005; s < 0.3; s += 0.005) {
      if (Math.sign(roll(s)) !== Math.sign(roll(s - 0.005))) crossings++;
      largest = Math.max(largest, Math.abs(roll(s)));
    }
    expect(crossings).toBeGreaterThanOrEqual(5);
    expect(largest).toBeLessThan(0.06);
    for (let s = 0.35; s < poke.duration; s += 0.01) expect(Math.abs(roll(s))).toBeLessThan(0.003);
  });

  test("it is rigid: its motions and lively moods squash far less than the shared ones", () => {
    const squash = (delta: { squashX?: number; squashY?: number }) =>
      Math.max(Math.abs(delta.squashX ?? 0), Math.abs(delta.squashY ?? 0));
    for (const name of ["jump", "bounce", "settle", "slump", "poke"] as const) {
      let own = 0;
      let shared = 0;
      for (let i = 0; i <= 200; i++) {
        own = Math.max(own, squash(crystal.motions![name]!.delta(i / 200, { x: 0, y: 0 })));
        shared = Math.max(shared, squash(MOTIONS[name].delta(i / 200, { x: 0, y: 0 })));
      }
      expect(own).toBeLessThanOrEqual(0.03);
      expect(own).toBeLessThan(shared / 2);
    }
    for (const mood of ["happy", "surprised", "sorry"] as const) {
      for (let t = 0; t < 3; t += 0.05) {
        const shared = MOOD_TARGETS[mood](t, createNoise(7), "lively");
        const pose = crystal.moods![mood]!(shared, t, createNoise(7), "lively");
        expect(Math.abs((pose.squashY ?? 1) - 1)).toBeLessThanOrEqual(0.025);
      }
    }
  });

  test("a jump shows every face in the air and lands facing front with the point back at rest", () => {
    const jump = crystal.motions!.jump!;
    const apex = jump.delta(0.42, { x: 0, y: 0 });
    const landing = jump.delta(0.7199, { x: 0, y: 0 });
    expect(apex.yaw).toBeCloseTo(Math.PI, 1);
    expect(apex.flex).toBeGreaterThan(0.4);
    // One whole turn: the face is front again as the point touches down.
    expect(landing.yaw).toBeCloseTo(Math.PI * 2, 3);
    expect(landing.flex ?? 0).toBeCloseTo(0, 2);
  });
});
