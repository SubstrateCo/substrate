import { bodyGeometry, bodyRadii, PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { INPUT } from "../test-support.ts";
import { describeCharacterContract } from "./contract.ts";
import { turned } from "./profile.ts";
import { star } from "./star.ts";
import { describe, expect, spyOn, test } from "bun:test";

describeCharacterContract("star");

const REST = bodyRadii("star", 0);
const outline = (clock: number, flex: number) => [...star.outline!(REST, { clock, flex })];
/** The sample nearest each point, clockwise from the top one. */
const sampleAt = (degrees: number) =>
  Math.round((((degrees % 360) + 360) % 360) / (360 / PROFILE_SAMPLES)) % PROFILE_SAMPLES;
const TIPS = [-90, -18, 54, 126, 198].map(sampleAt);
const VALLEYS = [-54, 18, 90, 162, 234].map(sampleAt);
const longestTip = (radii: readonly number[]) =>
  TIPS.reduce((best, tip, k) => ((radii[tip] ?? 0) > (radii[TIPS[best]!] ?? 0) ? k : best), 0);

describe("star character", () => {
  test("the twinkle passes from point to point, clockwise, and never moves the valleys", () => {
    const fifth = 2.5 / 5;
    expect([0, 1, 2, 3, 4].map((k) => longestTip(outline(k * fifth, 0)))).toEqual([0, 1, 2, 3, 4]);
    for (let clock = 0; clock < 2.5; clock += 0.1)
      for (const valley of VALLEYS) expect(outline(clock, 0)[valley]).toBeCloseTo(REST[valley]!, 2);
  });

  test("flex flares all five points out together and tucks them in, around the face core", () => {
    const rest = outline(1.3, 0);
    const flared = outline(1.3, 1);
    const tucked = outline(1.3, -1);
    const grown = TIPS.map((tip) => flared[tip]! - rest[tip]!);
    expect(Math.min(...grown)).toBeGreaterThan(0.06);
    expect(Math.max(...grown) - Math.min(...grown)).toBeLessThan(0.01);
    for (const tip of TIPS) expect(tucked[tip]!).toBeLessThan(rest[tip]! - 0.12);
    expect(Math.min(...tucked)).toBeGreaterThanOrEqual(bodyGeometry("star").faceRadius!);
  });

  test("a jump tucks the points in on the crouch and bursts them out at the top", () => {
    const jump = star.motions!.jump!;
    const crouch = jump.delta(0.15, { x: 0, y: 0 });
    const top = jump.delta(0.43, { x: 0, y: 0 });
    expect(crouch.squashY!).toBeLessThan(0);
    expect(crouch.flex!).toBeLessThan(-0.4);
    expect(top.hop!).toBeGreaterThan(14);
    expect(top.flex!).toBeGreaterThan(0.8);
  });

  test("a flip is a cartwheel: a whole clockwise turn over the points, never through the floor", () => {
    const flip = star.motions!.flip!;
    const fifth = (Math.PI * 2) / 5;
    // How far below its centre the turned outline reaches, in view units.
    const reach = (roll: number) =>
      Math.max(...turned(REST, roll).map((r, i) => r * Math.sin(profileAngle(i)))) * BODY_RADIUS;
    const standing = reach(0);
    let previous = flip.delta(0, { x: 0, y: 0 });
    const landings: number[] = [];
    for (let i = 1; i <= 1000; i++) {
      const delta = flip.delta(i / 1000, { x: 0, y: 0 });
      const roll = delta.roll ?? 0;
      // It turns one way only, and travels right while it turns, as a wheel does.
      expect(roll).toBeGreaterThanOrEqual((previous.roll ?? 0) - 1e-9);
      if (roll < Math.PI * 2) expect(delta.x!).toBeGreaterThanOrEqual((previous.x ?? 0) - 1e-9);
      expect(reach(roll) - (delta.hop ?? 0)).toBeLessThanOrEqual(standing + 0.4);
      const k = Math.round(roll / fifth);
      if (k > 0 && Math.abs(roll - k * fifth) < 0.002 && !landings.includes(k)) {
        landings.push(k);
        // It lands on the next pair of legs with the rest silhouette, on the floor.
        expect(reach(roll)).toBeCloseTo(standing, 0);
        expect(delta.hop!).toBeLessThan(0.6);
      }
      previous = delta;
    }
    expect(landings).toEqual([1, 2, 3, 4, 5]);
    const vaults = [0.1, 0.25, 0.4].map((p) => flip.delta(p, { x: 0, y: 0 }).hop!);
    expect(Math.max(...vaults)).toBeGreaterThan(3);
  });

  test("asleep the twinkle stops, so the outline holds still while awake it keeps moving", () => {
    const input: ControllerInput = { ...INPUT, body: "star", mood: "asleep", ambient: "subtle" };
    const bodyAt = (mood: ControllerInput["mood"]) => {
      const avatar = new AvatarController(3, { ...input, mood }, 0);
      const paths: string[] = [];
      for (let now = 0; now <= 6000; now += 16) {
        const frame = avatar.frame(now, { lastActivity: now, look: null });
        if (now === 4000 || now === 6000) paths.push(frame.body);
      }
      return paths;
    };
    const [asleepEarly, asleepLate] = bodyAt("asleep");
    const [awakeEarly, awakeLate] = bodyAt("thinking");
    expect(asleepLate).toBe(asleepEarly!);
    expect(awakeLate).not.toBe(awakeEarly!);
  });

  test("twinkle outlines and cartwheel lift evaluate trig once per frame instead of per sample", () => {
    outline(0.5, 0.2);
    star.motions!.flip!.delta(0.25, { x: 0, y: 0 });
    const sin = spyOn(Math, "sin");
    const cos = spyOn(Math, "cos");
    try {
      const radii = outline(1.5, 0.5);
      expect(radii[TIPS[0]!]!).toBeGreaterThan(REST[TIPS[0]!]!);
      expect(sin.mock.calls.length + cos.mock.calls.length).toBeLessThanOrEqual(2);

      sin.mockClear();
      cos.mockClear();
      const flip = star.motions!.flip!.delta(0.25, { x: 0, y: 0 });
      expect(flip.hop!).toBeGreaterThan(0);
      expect(sin.mock.calls.length + cos.mock.calls.length).toBeLessThanOrEqual(5);
    } finally {
      sin.mockRestore();
      cos.mockRestore();
    }
  });
});
