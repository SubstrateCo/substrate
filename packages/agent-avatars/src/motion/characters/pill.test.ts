import { bodyRadii, profileAngle } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { describeCharacterContract } from "./contract.ts";
import { pill } from "./pill.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("pill");

const REST = bodyRadii("pill", 0);
const PARAMS = { x: 0.8, y: -0.2 };

/** How far below its centre the pill reaches when turned by `roll`, minus its hop. */
function floorGap(roll: number, hop: number): number {
  let lowest = -Infinity;
  REST.forEach((r, i) => {
    lowest = Math.max(lowest, r * BODY_RADIUS * Math.sin(profileAngle(i) + roll));
  });
  return lowest - hop;
}

describe("pill character", () => {
  test("it rocks on its round ends: the lowest point stays on the floor", () => {
    const floor = floorGap(0, 0);
    const poses: { roll?: number; hop?: number }[] = [];
    for (const name of ["shake", "wiggle", "poke", "peek"] as const)
      for (let i = 0; i <= 100; i++) poses.push(pill.motions![name]!.delta(i / 100, PARAMS));
    for (let t = 0; t <= 4; t += 0.05) {
      const shared = MOOD_TARGETS.happy(t, createNoise(7), "lively");
      poses.push(pill.moods!.happy!(shared, t, createNoise(7), "lively"));
    }
    const rocked = poses.filter((pose) => Math.abs(pose.roll ?? 0) > 0.1);
    expect(rocked.length).toBeGreaterThan(20);
    for (const pose of poses)
      expect(Math.abs(floorGap(pose.roll ?? 0, pose.hop ?? 0) - floor)).toBeLessThan(0.3);
  });

  test("turning side-on shows it end-on, as wide as it is tall", () => {
    const spin = pill.motions!.spin!;
    let narrowest = 1;
    for (let i = 0; i <= 400; i++) {
      const delta = spin.delta(i / 400, PARAMS);
      if (Math.abs(Math.cos(delta.yaw ?? 0)) < 0.02)
        narrowest = Math.min(narrowest, 1 + (delta.squashX ?? 0));
    }
    const height = REST[18]!;
    expect(Math.abs(narrowest - height)).toBeLessThan(0.02);
    expect(spin.delta(1 - 1e-6, PARAMS).squashX ?? 0).toBeCloseTo(0, 2);
  });

  test("flex sets its length: long and slim, or short and tall", () => {
    const outline = pill.outline!;
    const width = (flex: number) => {
      const r = outline(REST, { clock: 0, flex });
      return r[0]! + r[36]!;
    };
    const height = (flex: number) => {
      const r = outline(REST, { clock: 0, flex });
      return r[18]! + r[54]!;
    };
    expect(width(1)).toBeGreaterThan(width(0) * 1.05);
    expect(height(1)).toBeLessThan(height(0) * 0.97);
    expect(width(-1)).toBeLessThan(width(0) * 0.95);
    expect(height(-1)).toBeGreaterThan(height(0) * 1.03);
  });

  test("the log roll turns the face over once without leaving the floor", () => {
    const flip = pill.motions!.flip!;
    let highest = 0;
    for (let i = 0; i <= 200; i++)
      highest = Math.max(highest, flip.delta(i / 200, PARAMS).hop ?? 0);
    expect(highest).toBeLessThan(2);
    expect(flip.delta(1 - 1e-6, PARAMS).pitch!).toBeCloseTo(Math.PI * 2, 2);
  });
});
