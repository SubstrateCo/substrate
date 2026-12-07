import { bodyGeometry } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import type { PoseDelta } from "../pose.ts";
import { describeCharacterContract } from "./contract.ts";
import { radiusAt } from "./profile.ts";
import { squircle } from "./squircle.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("squircle");

const motions = squircle.motions!;
const radii = bodyGeometry("squircle").radii;
const REST_BOTTOM = BODY_RADIUS;

/** How far below the floor the lowest point of the body reaches (negative: above it). */
function belowFloor(pose: PoseDelta): number {
  let lowest = -Infinity;
  for (let degree = 0; degree < 360; degree += 0.5) {
    const a = (degree * Math.PI) / 180;
    lowest = Math.max(lowest, BODY_RADIUS * radiusAt(radii, a) * Math.sin(a + (pose.roll ?? 0)));
  }
  return lowest - (pose.hop ?? 0) - REST_BOTTOM;
}

function samples(name: "wiggle" | "spin", steps = 800) {
  const spec = motions[name]!;
  return Array.from({ length: steps + 1 }, (_, i) => ({
    p: i / steps,
    ...spec.delta(i / steps, { x: 0, y: 0 }),
  }));
}

/** The samples where the block squats hardest: its landings. */
function thuds(poses: ReturnType<typeof samples>, least: number) {
  return poses.filter((pose, i) => {
    const s = pose.squashY ?? 0;
    return s < -least && s <= (poses[i - 1]?.squashY ?? 0) && s < (poses[i + 1]?.squashY ?? 0);
  });
}

describe("squircle character", () => {
  test("it rocks, leans and tumbles on its corners with a corner always on the floor", () => {
    const grounded: PoseDelta[] = [];
    for (const name of ["wiggle", "spin", "peek"] as const)
      for (let i = 0; i <= 300; i++) grounded.push(motions[name]!.delta(i / 300, { x: 0, y: 0 }));
    for (const mood of ["confused", "dizzy"] as const)
      for (let t = 0; t <= 6; t += 0.05) {
        const shared = MOOD_TARGETS[mood](t, createNoise(7), "lively");
        grounded.push(squircle.moods![mood]!(shared, t, createNoise(7), "lively"));
      }
    const gaps = grounded.map(belowFloor);
    expect(Math.max(...gaps.map(Math.abs))).toBeLessThan(0.25);

    // The roll in the air clears the floor too.
    let deepest = -Infinity;
    for (let i = 0; i <= 300; i++)
      deepest = Math.max(deepest, belowFloor(motions.spinBounce!.delta(i / 300, { x: 0, y: 0 })));
    expect(deepest).toBeLessThan(0.25);
  });

  test("each rock lands flat with a thud, and the rocks get smaller and quicker", () => {
    const poses = samples("wiggle");
    const landings = thuds(poses, 0.005);
    expect(landings.length).toBeGreaterThanOrEqual(3);
    for (const landing of landings) {
      expect(Math.abs(landing.roll ?? 0)).toBeLessThan(0.01);
      expect(landing.hop ?? 0).toBeLessThan(0.1);
    }
    const rocks = [0, ...landings.map((l) => l.p)].slice(0, -1).map((start, i) => {
      const end = landings[i]!.p;
      const tilts = poses
        .filter((pose) => pose.p > start && pose.p < end)
        .map((pose) => pose.roll ?? 0);
      const peak = tilts.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
      return { peak, length: end - start };
    });
    for (let i = 1; i < rocks.length; i++) {
      expect(Math.sign(rocks[i]!.peak)).toBe(-Math.sign(rocks[i - 1]!.peak));
      expect(Math.abs(rocks[i]!.peak)).toBeLessThan(Math.abs(rocks[i - 1]!.peak));
      expect(rocks[i]!.length).toBeLessThan(rocks[i - 1]!.length);
    }
  });

  test("its spin twirls balanced on one corner, then drops flat with one thud", () => {
    const poses = samples("spin");
    const twirling = poses.filter((pose) => (pose.yaw ?? 0) > 0.05 && (pose.yaw ?? 0) < 6.2);
    expect(twirling.length).toBeGreaterThan(100);
    for (const pose of twirling)
      expect(Math.abs((pose.roll ?? 0) - Math.PI / 4)).toBeLessThan(0.01);

    const landings = thuds(poses, 0.03);
    expect(landings.length).toBe(1);
    expect(Math.abs(landings[0]!.roll ?? 0)).toBeLessThan(0.01);
    expect(landings[0]!.yaw).toBeCloseTo(Math.PI * 2, 3);
  });
});
