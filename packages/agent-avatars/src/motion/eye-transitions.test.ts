import { BODIES, EYE_STYLES, WORLDS } from "../config/presets.ts";
import { bodyGeometry } from "../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { buildFrame, type FrameInput } from "./frame/frame.ts";
import { NEUTRAL_POSE, type EyeKind } from "./pose.ts";
import { describe, expect, test } from "bun:test";

const KINDS: EyeKind[] = ["open", "closed", "happy", "heart", "spiral", "squeeze"];
const INPUT: ControllerInput = {
  mood: "listening",
  body: "circle",
  eyes: "round",
  world: "floor",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };
const MOODS: Record<EyeKind, ControllerInput["mood"]> = {
  open: "listening",
  closed: "asleep",
  happy: "happy",
  heart: "love",
  spiral: "dizzy",
  squeeze: "listening",
};

const CONFIGS = BODIES.flatMap((body) =>
  EYE_STYLES.flatMap((eyes) => WORLDS.map((world) => ({ ...INPUT, body, eyes, world }))),
);

function eyeInput(config: ControllerInput, kind: EyeKind): FrameInput {
  return {
    body: new AvatarController(1, config, 0).still(0, ENV).body,
    details: [],
    detailVisibility: 1,
    geometry: bodyGeometry(config.body),
    eyes: config.eyes,
    world: config.world,
    pose: { ...NEUTRAL_POSE },
    eyeKind: kind,
    eyeSpin: 0,
    openL: 1,
    openR: 1,
    eyeLift: 0,
    particles: null,
    particleAge: 0,
    t: 0,
    eyeVisibility: 1,
  };
}

function pathIdentity(path: string) {
  const commands = path.match(/[A-Za-z]/g)?.join("");
  const points = path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  // Closed and happy share a quadratic arc, but curve in opposite directions.
  return { commands, arcDirection: commands === "MQ" ? Math.sign(points[3]! - points[1]!) : 0 };
}

describe("eye transition concealment", () => {
  const config = INPUT;
  for (const kind of KINDS) {
    test(`${kind} preserves each body and eye design across the visibility envelope`, () => {
      for (const config of CONFIGS) {
        const input = eyeInput(config, kind);
        const shown = buildFrame(input);
        for (const visibility of [0, 0.25, 0.5, 1]) {
          const frame = buildFrame({ ...input, eyeVisibility: visibility });
          expect(frame.body).toBe(shown.body);
          expect(frame.matrix).toEqual(shown.matrix);
          expect(frame.shadow).toEqual(shown.shadow);
          for (let i = 0; i < 2; i++) {
            expect(frame.eyes[i]!.opacity).toBe(visibility);
            expect(frame.eyes[i]!.d).toBe(shown.eyes[i]!.d);
            expect(frame.eyes[i]!.strokeWidth).toBe(shown.eyes[i]!.strokeWidth);
          }
        }
      }
    });
  }

  for (const from of KINDS) {
    for (const to of KINDS.filter((kind) => kind !== from)) {
      test(`${from} to ${to} swaps while hidden and reopens gradually`, () => {
        for (const config of CONFIGS) {
          const avatar = new AvatarController(1, { ...config, mood: MOODS[from] }, 0);
          avatar.still(0, ENV);
          avatar.frame(0, ENV);
          let start = 0;
          if (from === "squeeze") {
            avatar.play("poke", 0);
            for (let now = 0; now <= 210; now += 10) avatar.frame(now, ENV);
            start = 210;
          }
          avatar.play("nod", start);
          avatar.update({ ...config, mood: MOODS[to] }, start);
          if (to === "squeeze") avatar.play("poke", start);
          const shown = avatar.frame(start, ENV);
          const duration = to === "closed" ? 700 : 90;
          const before = avatar.frame(start + duration - 10, ENV);
          const hidden = avatar.frame(start + duration, ENV);
          const opening = avatar.frame(start + duration + 10, ENV);
          const reopened = avatar.frame(start + duration + 110, ENV);
          const expected = buildFrame(eyeInput(config, to));
          for (const i of [0, 1]) {
            expect(shown.eyes[i]!.opacity).toBe(1);
            expect(before.eyes[i]!.opacity).toBeLessThan(0.05);
            expect(hidden.eyes[i]!.opacity).toBe(0);
            expect(opening.eyes[i]!.opacity).toBeGreaterThan(0);
            expect(opening.eyes[i]!.opacity).toBeLessThan(0.05);
            expect(reopened.eyes[i]!.opacity).toBe(1);
            expect(pathIdentity(reopened.eyes[i]!.d)).toEqual(pathIdentity(expected.eyes[i]!.d));
            expect(reopened.eyes[i]!.stroked).toBe(expected.eyes[i]!.stroked);
          }
          for (const frame of [shown, before, hidden, opening, reopened]) {
            expect(frame.matrix.every(Number.isFinite)).toBe(true);
            expect(frame.body).not.toMatch(/NaN|Infinity/);
            expect(frame.transform).not.toMatch(/NaN|Infinity/);
            for (const eye of frame.eyes) {
              expect(eye.d).not.toMatch(/NaN|Infinity/);
              expect(
                [eye.opacity, eye.strokeWidth, eye.glint.x, eye.glint.y, eye.glint.r].every(
                  Number.isFinite,
                ),
              ).toBe(true);
            }
          }
        }
      });
    }
  }

  test("rapid reversal and retargeting keep the displayed envelope", () => {
    const avatar = new AvatarController(1, config, 0);
    avatar.still(0, ENV);
    avatar.frame(0, ENV);
    avatar.play("nod", 0);
    avatar.update({ ...config, mood: "love" }, 0);
    avatar.frame(0, ENV);
    const closing = avatar.frame(45, ENV).eyes[0].opacity;
    expect(closing).toBeGreaterThan(0.2);
    expect(closing).toBeLessThan(0.8);
    avatar.update(config, 45);
    expect(avatar.frame(45, ENV).eyes[0].opacity).toBe(closing);
    const reopening = avatar.frame(65, ENV).eyes[0].opacity;
    expect(reopening).toBeGreaterThan(closing);
    avatar.update({ ...config, mood: "dizzy" }, 65);
    expect(avatar.frame(65, ENV).eyes[0].opacity).toBe(reopening);
    expect(avatar.frame(155, ENV).eyes[0].opacity).toBe(0);
    const opening = avatar.frame(175, ENV).eyes[0].opacity;
    avatar.update(config, 175);
    expect(avatar.frame(175, ENV).eyes[0].opacity).toBe(opening);
    expect(avatar.frame(265, ENV).eyes[0].opacity).toBe(0);
    expect(avatar.frame(375, ENV).eyes[0].opacity).toBe(1);
  });

  test("interrupted poke and wink do not reset a partial eye swap", () => {
    const avatar = new AvatarController(1, config, 0);
    avatar.still(0, ENV);
    avatar.frame(0, ENV);
    avatar.play("poke", 0);
    avatar.frame(0, ENV);
    const before = avatar.frame(40, ENV);
    avatar.play("wink", 45);
    const interrupted = avatar.frame(48, ENV);
    expect(Math.abs(interrupted.eyes[0].opacity - before.eyes[0].opacity)).toBeLessThan(0.1);
    let now = 64;
    for (const motion of ["poke", "wink", "nod", "poke"] as const) {
      const previous = avatar.frame(now, ENV);
      avatar.play(motion, now);
      const replacement = avatar.frame(now, ENV);
      expect(replacement.eyes).toEqual(previous.eyes);
      expect(replacement.matrix).toEqual(previous.matrix);
      now += 32;
    }
    for (; now <= 1200; now += 16) avatar.frame(now, ENV);
    expect(avatar.frame(1300, ENV).eyes[0].opacity).toBe(1);
  });
});
