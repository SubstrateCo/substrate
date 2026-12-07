import type { Mood } from "../../config/presets.ts";
import { bodyGeometry, profileAngle } from "../../geometry/bodies.ts";
import { AvatarController } from "../controller.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import type { PoseDelta } from "../pose.ts";
import { pathExtent } from "../test-support.ts";
import { describeCharacterContract } from "./contract.ts";
import { prism } from "./prism.ts";
import { radiusAt } from "./profile.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("prism");

const REST = bodyGeometry("prism").radii;
const motion = (name: "wiggle" | "peek", p: number) =>
  prism.motions![name]!.delta(p, { x: 0, y: 0 });

/** The lowest point of the outline after the frame's roll about the centre and its hop. */
function lowest({ roll = 0, hop = 0 }: PoseDelta): number {
  let low = -Infinity;
  for (let k = 0; k < 720; k++) {
    const a = (k / 720) * Math.PI * 2;
    const r = radiusAt(REST, a) * BODY_RADIUS;
    low = Math.max(low, r * Math.cos(a) * Math.sin(roll) + r * Math.sin(a) * Math.cos(roll) - hop);
  }
  return low;
}

describe("prism character", () => {
  test("it tips onto a base corner, so a tipped prism still stands on the floor", () => {
    const floor = lowest({});
    expect(Math.abs(motion("peek", 0.5).roll ?? 0)).toBeGreaterThan(0.3);
    for (let i = 0; i <= 100; i++) {
      expect(lowest(motion("peek", i / 100))).toBeCloseTo(floor, 0);
      expect(lowest(motion("wiggle", i / 100))).toBeCloseTo(floor, 0);
    }
  });

  test("a rock falls from corner to corner, smaller each time, and ends flat on its base", () => {
    const peaks: number[] = [];
    let previous = 0;
    let rising = true;
    for (let i = 1; i <= 400; i++) {
      const roll = motion("wiggle", i / 400).roll ?? 0;
      const growing = Math.abs(roll) > Math.abs(previous);
      if (rising && !growing) peaks.push(previous);
      rising = growing;
      previous = roll;
    }
    expect(peaks).toHaveLength(3);
    for (let i = 1; i < peaks.length; i++) {
      expect(Math.sign(peaks[i]!)).toBe(-Math.sign(peaks[i - 1]!));
      expect(Math.abs(peaks[i]!)).toBeLessThan(Math.abs(peaks[i - 1]!));
    }
    expect(motion("wiggle", 1 - 1e-6).roll ?? 0).toBe(0);
  });

  test("flex moves only the apex, so the lower body under the face plate never moves", () => {
    const outline = prism.outline!;
    const up = outline(REST, { clock: 0, flex: 1 });
    const down = outline(REST, { clock: 0, flex: -1 });
    const apex = REST.findIndex((_, i) => Math.abs(profileAngle(i) - (Math.PI * 3) / 2) < 1e-9);
    expect(up[apex]!).toBeGreaterThan(REST[apex]! * 1.08);
    expect(down[apex]!).toBeLessThan(REST[apex]! * 0.95);
    // The plate reaches 9 units above the centre, a quarter of the body radius.
    REST.forEach((r, i) => {
      if (Math.sin(profileAngle(i)) < -0.5) return;
      expect(up[i]!).toBeCloseTo(r, 3);
      expect(down[i]!).toBeCloseTo(r, 3);
    });
  });

  test("the apex stands tall when surprised and sags when sorry", () => {
    const top = (mood: Mood) =>
      pathExtent(
        new AvatarController(
          3,
          {
            body: "prism",
            world: "floor",
            mood,
            eyes: "round",
            ambient: "lively",
            sleepAfter: 0,
            drowsyFor: 0,
            speaking: false,
            level: null,
          },
          0,
        ).still(0, { lastActivity: 0, look: null }).body,
      );
    expect(top("surprised")).toBeGreaterThan(top("waiting") + 1);
    expect(top("sorry")).toBeLessThan(top("waiting") - 0.5);
  });
});
