import type { Gesture } from "../../config/presets.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS, type Frame } from "../frame/frame.ts";
import { MOTIONS } from "../gestures/gestures.ts";
import { frameMatrix } from "../test-support.ts";
import { describeCharacterContract } from "./contract.ts";
import { egg } from "./egg.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("egg");

const INPUT: ControllerInput = {
  body: "egg",
  world: "floor",
  mood: "focused",
  eyes: "round",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };

/** Where a point of the body, in body units from its centre, is drawn. */
const drawnX = (frame: Frame, x: number, y: number) => {
  const [a, , c, , e] = frameMatrix(frame);
  return a * x + c * y + e;
};

function run(gesture: Gesture, seconds: number): Frame[] {
  const avatar = new AvatarController(3, INPUT, 0);
  const frames: Frame[] = [];
  for (let now = 0; now <= 500 + seconds * 1000; now += 16) {
    if (now === 496) avatar.play(gesture, now);
    if (now >= 496) frames.push(avatar.frame(now, ENV));
    else avatar.frame(now, ENV);
  }
  return frames;
}

describe("egg rocks like a roly-poly", () => {
  test("a peek leans on the round base: the top travels far while the base stays put", () => {
    const frames = run("peek", 2.4);
    const rest = frames[0]!;
    const shift = (frame: Frame, y: number) => drawnX(frame, 0, y) - drawnX(rest, 0, y);
    const base = Math.max(...frames.map((f) => Math.abs(shift(f, BODY_RADIUS))));
    const top = Math.max(...frames.map((f) => Math.abs(shift(f, -BODY_RADIUS))));
    expect(top).toBeGreaterThan(18);
    expect(base).toBeLessThan(1.5);
  });

  test("a poke sets the egg rocking, each swing smaller, and it ends upright", () => {
    const poke = egg.motions!.poke!;
    const rolls = Array.from(
      { length: 401 },
      (_, i) => poke.delta(i / 400, { x: 0.6, y: 0 }).roll!,
    );
    const swings: number[] = [];
    let peak = 0;
    for (let i = 1; i < rolls.length; i++) {
      const roll = rolls[i]!;
      if (Math.sign(roll) !== Math.sign(rolls[i - 1]!) && Math.abs(peak) > 0.01) {
        swings.push(Math.abs(peak));
        peak = 0;
      }
      if (Math.abs(roll) > Math.abs(peak)) peak = roll;
    }
    expect(swings.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < swings.length; i++) expect(swings[i]!).toBeLessThan(swings[i - 1]!);
    expect(Math.abs(rolls.at(-1)!)).toBeLessThan(0.01);
  });

  test("the jump is careful: half the shared height, and it lands with a wobble", () => {
    const jump = egg.motions!.jump!;
    const sample = (p: number) => jump.delta(p, { x: 0, y: 0 });
    const ps = Array.from({ length: 401 }, (_, i) => i / 400);
    const hop = (spec: typeof jump) =>
      Math.max(...ps.map((p) => spec.delta(p, { x: 0, y: 0 }).hop ?? 0));
    expect(hop(jump)).toBeLessThanOrEqual(hop(MOTIONS.jump) / 2);
    const landing = ps.filter((p) => (sample(p).hop ?? 0) === 0 && p > 0.5);
    const rolls = landing.map((p) => sample(p).roll ?? 0);
    expect(Math.max(...rolls)).toBeGreaterThan(0.05);
    expect(Math.min(...rolls)).toBeLessThan(-0.03);
  });

  test("the hard shell never squashes more than a few percent in its own motions", () => {
    for (const spec of Object.values(egg.motions!)) {
      for (let i = 0; i <= 400; i++) {
        const delta = spec.delta(i / 400, { x: 1, y: 0 });
        expect(Math.abs(delta.squashY ?? 0)).toBeLessThanOrEqual(0.05);
        expect(Math.abs(delta.squashX ?? 0)).toBeLessThanOrEqual(0.05);
      }
    }
  });
});
