import { bodyRadii } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import type { Frame } from "../frame/frame.ts";
import { TAU } from "../math.ts";
import { frameMatrix } from "../test-support.ts";
import { describeCharacterContract } from "./contract.ts";
import { diamond } from "./diamond.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("diamond");

const INPUT: ControllerInput = {
  body: "diamond",
  eyes: "round",
  world: "floor",
  mood: "waiting",
  ambient: "lively",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const QUARTER = 18;

/** A point of the body, given relative to its centre, in view coordinates. */
const place = (frame: Frame, x: number, y: number) => {
  const [a, b, c, d, e, f] = frameMatrix(frame);
  return [a * x + c * y + e, b * x + d * y + f];
};
const roll = (frame: Frame) => {
  const [a, b] = frameMatrix(frame);
  return Math.atan2(b, a);
};
const lowest = (frame: Frame) => {
  const numbers = Array.from(frame.body.matchAll(/-?\d+(?:\.\d+)?/g), (m) => Number(m[0]));
  let low = -Infinity;
  for (let i = 0; i + 1 < numbers.length; i += 2)
    low = Math.max(low, place(frame, numbers[i]!, numbers[i + 1]!)[1]!);
  return low;
};

describe("diamond character", () => {
  test("it rocks on its bottom point: the point stays planted while the top swings", () => {
    const avatar = new AvatarController(3, INPUT, 0);
    for (let now = 0; now <= 1000; now += 16) avatar.frame(now, ENV);
    avatar.play("wiggle", 1000);
    let tip = 0;
    let top = 0;
    const start = avatar.frame(1000, ENV);
    const [tipX = 0] = place(start, 0, 33);
    const [topX = 0] = place(start, 0, -33);
    for (let now = 1016; now <= 2000; now += 16) {
      const frame = avatar.frame(now, ENV);
      tip = Math.max(tip, Math.abs(place(frame, 0, 33)[0]! - tipX));
      top = Math.max(top, Math.abs(place(frame, 0, -33)[0]! - topX));
    }
    expect(top).toBeGreaterThan(8);
    expect(tip).toBeLessThan(1);
  });

  test("a spin turns the face twice like a top, and wobbles only once it slows", () => {
    const spin = diamond.motions!.spin!;
    const end = spin.delta(1 - 1e-6, { x: 0, y: 0 }).yaw ?? 0;
    expect(Math.abs(end - 2 * TAU)).toBeLessThan(0.01);
    let fast = 0;
    let slow = 0;
    for (let p = 0; p < 1; p += 0.005) {
      const lean = Math.abs(spin.delta(p, { x: 0, y: 0 }).roll ?? 0);
      if (p < 0.35) fast = Math.max(fast, lean);
      else slow = Math.max(slow, lean);
    }
    expect(fast).toBeLessThan(0.005);
    expect(slow).toBeGreaterThan(0.05);
  });

  test("asleep it lies on a flat side near the floor, and wakes back onto its point", () => {
    const avatar = new AvatarController(3, INPUT, 0);
    const standing = lowest(avatar.frame(0, ENV));
    avatar.update({ ...INPUT, mood: "asleep" }, 16);
    let frame = avatar.frame(16, ENV);
    for (let now = 32; now <= 3000; now += 16) frame = avatar.frame(now, ENV);
    expect(Math.abs(roll(frame) - Math.PI / 4)).toBeLessThan(0.02);
    expect(Math.abs(lowest(frame) - standing)).toBeLessThan(4);
    avatar.update(INPUT, 3016);
    for (let now = 3016; now <= 5000; now += 16) frame = avatar.frame(now, ENV);
    expect(Math.abs(roll(frame))).toBeLessThan(0.06);
  });

  test("flex sharpens the four points when alert and dulls them when low, sides held", () => {
    const base = bodyRadii("diamond", 0);
    const sharp = diamond.outline!(base, { clock: 0, flex: 1 });
    const dull = diamond.outline!(base, { clock: 0, flex: -1 });
    for (let k = 0; k < 4; k++) {
      const point = k * QUARTER;
      const side = point + QUARTER / 2;
      expect(sharp[point]! - base[point]!).toBeGreaterThan(0.06);
      expect(dull[point]! - base[point]!).toBeLessThan(-0.06);
      expect(Math.abs(sharp[side]! - base[side]!)).toBeLessThan(0.001);
    }
  });
});
