import type { Mood } from "../../config/presets.ts";
import { bodyRadii, profileAngle } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS, type Frame } from "../frame/frame.ts";
import type { Motion } from "../gestures/gestures.ts";
import { frameMatrix } from "../test-support.ts";
import { describeCharacterContract } from "./contract.ts";
import { hexagon } from "./hexagon.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("hexagon");

const INPUT: ControllerInput = {
  body: "hexagon",
  eyes: "round",
  world: "floor",
  mood: "listening",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const REST = bodyRadii("hexagon", 0);

/** The lowest point of the drawn outline, in view units (y grows down). */
function lowest(frame: Frame): number {
  const [, b, , d, , f] = frameMatrix(frame);
  let low = -Infinity;
  REST.forEach((r, i) => {
    const angle = profileAngle(i);
    const x = r * BODY_RADIUS * Math.cos(angle);
    const y = r * BODY_RADIUS * Math.sin(angle);
    low = Math.max(low, b * x + d * y + f);
  });
  return low;
}
const tilt = (frame: Frame) => {
  const [a, b] = frameMatrix(frame);
  return Math.abs(Math.atan2(b, a));
};

/** How far the body leaves the floor (either way) and how far it tilts, over a run. */
function onFloor(mood: Mood, motion: Motion | null, from: number, to: number) {
  const input = { ...INPUT, mood, ambient: motion ? "off" : "lively" } as const;
  const avatar = new AvatarController(3, input, 0);
  const floor = lowest(new AvatarController(3, INPUT, 0).still(0, ENV));
  if (motion) avatar.play(motion, 0, { x: 1, y: 0 });
  let gap = 0;
  let lean = 0;
  for (let now = 0; now <= to; now += 16) {
    const frame = avatar.frame(now, { lastActivity: now, look: null });
    if (now < from) continue;
    gap = Math.max(gap, Math.abs(lowest(frame) - floor));
    lean = Math.max(lean, tilt(frame));
  }
  return { gap, lean };
}

describe("hexagon character", () => {
  test("a spin clicks the face round in six sixths and holds still on each flat", () => {
    const spin = hexagon.motions!.spin!;
    for (let click = 1; click <= 6; click++) {
      // The last 40% of each click is the hold.
      const holdStart = 0.1 + (0.9 * (click - 0.4)) / 6;
      const holdEnd = 0.1 + (0.9 * (click - 0.02)) / 6;
      for (const p of [holdStart, (holdStart + holdEnd) / 2, holdEnd]) {
        expect(spin.delta(p, { x: 0, y: 0 }).yaw!).toBeCloseTo((click * Math.PI) / 3, 2);
      }
    }
  });

  test("tipping gestures lean on a bottom corner, which stays on the floor", () => {
    for (const motion of ["wiggle", "peek", "poke"] as const) {
      const { gap, lean } = onFloor("listening", motion, 0, 1800);
      expect(`${motion} leans ${lean > 0.2}`).toBe(`${motion} leans true`);
      expect(`${motion} leaves the floor by ${gap.toFixed(2)}`).toBe(
        `${motion} leaves the floor by ${Math.min(gap, 0.6).toFixed(2)}`,
      );
    }
  });

  test("a lively confused hexagon rests its tilt on a corner instead of sinking into the floor", () => {
    // Before the first ambient roll kick, once the springs have arrived.
    const { gap, lean } = onFloor("confused", null, 1500, 2500);
    expect(lean).toBeGreaterThan(0.12);
    expect(gap).toBeLessThan(0.6);
  });
});
