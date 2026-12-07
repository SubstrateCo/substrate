import { bodyRadii, profileAngle } from "../../geometry/bodies.ts";
import { AvatarController } from "../controller.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOTIONS } from "../gestures/gestures.ts";
import { BILLOW_PERIOD, cloud } from "./cloud.ts";
import { describeCharacterContract } from "./contract.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("cloud");

const REST = bodyRadii("cloud", 0);
const sampleAt = (degrees: number) => Math.round((degrees / 360) * REST.length) % REST.length;
const outline = cloud.outline!;
const lift = (clock: number, flex: number, degrees: number) => {
  const i = sampleAt(degrees);
  return outline(REST, { clock, flex })[i]! / REST[i]! - 1;
};
const signChanges = (values: number[]) =>
  values.slice(1).filter((v, i) => Math.sign(v) !== Math.sign(values[i]!) && v !== 0).length;

describe("cloud character", () => {
  test("the flat base never moves, whatever the billow or the puff", () => {
    const base = REST.map((_, i) => i).filter((i) => Math.sin(profileAngle(i)) > 0.75);
    expect(base.length).toBeGreaterThan(10);
    for (const flex of [-1, 0, 1]) {
      for (let clock = 0; clock < BILLOW_PERIOD; clock += 0.25) {
        const radii = outline(REST, { clock, flex });
        for (const i of base) expect(radii[i]).toBe(REST[i]!);
      }
    }
  });

  test("the billow passes along the top from the left bump to the right bump", () => {
    const peakTime = (degrees: number) => {
      let best = 0;
      for (let clock = 0; clock < BILLOW_PERIOD; clock += 0.01)
        if (lift(clock, 0, degrees) > lift(best, 0, degrees)) best = clock;
      return best;
    };
    const left = peakTime(190);
    const middle = peakTime(255);
    const right = peakTime(355);
    expect(left).toBeLessThan(middle);
    expect(middle).toBeLessThan(right);
    // Each bump swells and falls back on its own, so the top reads as a wave and not a pulse.
    expect(right - left).toBeGreaterThan(BILLOW_PERIOD / 4);
  });

  test("a puff lifts every bump and a negative flex sinks them", () => {
    const puff = (flex: number, degrees: number) => lift(2, flex, degrees) - lift(2, 0, degrees);
    for (const degrees of [190, 255, 355]) {
      expect(puff(1, degrees)).toBeGreaterThan(0.04);
      expect(puff(-1, degrees)).toBeLessThan(-0.04);
    }
    // The valleys between the bumps lift less, so a puffed cloud keeps its three bumps.
    expect(puff(1, 207)).toBeLessThan(puff(1, 190));
    expect(puff(1, 335)).toBeLessThan(puff(1, 355));
  });

  test("a poke is absorbed with one soft refill instead of a jelly wobble", () => {
    const squash = (spec: typeof MOTIONS.poke) =>
      Array.from({ length: 200 }, (_, i) => spec.delta(i / 200, { x: 0, y: 0 }).squashY ?? 0);
    expect(signChanges(squash(cloud.motions!.poke!))).toBe(2);
    expect(signChanges(squash(MOTIONS.poke))).toBeGreaterThan(2);
  });

  test("when happy it floats up and stays aloft instead of hopping and landing", () => {
    const input = {
      body: "cloud",
      world: "floor",
      mood: "happy",
      eyes: "round",
      ambient: "off",
      sleepAfter: 0,
      drowsyFor: 0,
      speaking: false,
      level: null,
    } as const;
    const env = { lastActivity: 0, look: null };
    const centreY = (frame: { transform: string }) =>
      Number(/translate\([-\d.]+ ([-\d.]+)\)/.exec(frame.transform)![1]);
    const rest = centreY(new AvatarController(3, { ...input, mood: "waiting" }, 0).still(0, env));
    const avatar = new AvatarController(3, { ...input, ambient: "lively" }, 0);
    let lowest = -Infinity;
    for (let now = 0; now <= 9000; now += 16) {
      const y = centreY(avatar.frame(now, { ...env, lastActivity: now }));
      if (now >= 1500) lowest = Math.max(lowest, y);
    }
    // Screen y grows downward: the centre stays well above its resting height.
    expect(rest - lowest).toBeGreaterThan(0.05 * BODY_RADIUS);
  });
});
