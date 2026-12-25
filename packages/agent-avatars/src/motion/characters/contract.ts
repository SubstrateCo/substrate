import {
  AVAILABLE_GESTURES,
  MOODS,
  WORLDS,
  type AmbientLevel,
  type AvatarBody,
} from "../../config/presets.ts";
import { bodyGeometry, bodyRadii } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS, type Frame } from "../frame/frame.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { POSE_KEYS, type Pose, type PoseDelta } from "../pose.ts";
import { frameMatrix, pathExtent, Violations } from "../test-support.ts";
import { CHARACTERS } from "./registry.ts";
import { describe, expect, test } from "bun:test";

const FRAME = 1 / 60;
/** The outline may not move faster than this per frame, in body radii, on a clock at tempo 1. */
const OUTLINE_STEP = 0.03;
/** How far past the rest outline a body may reach, and the least room every body gets. */
const OUTLINE_GROWTH = 0.02;
const OUTLINE_LIMIT = 1.15;
const QUIET: readonly AmbientLevel[] = ["subtle", "off"];

/** The largest size a motion may add to each channel. Other channels may add up to 1. */
const MOTION_LIMITS: PoseDelta = {
  hop: 20,
  x: 16,
  z: 0.6,
  squashX: 0.3,
  squashY: 0.3,
  scale: 0.2,
};

const angular = (key: keyof Pose) => key === "yaw" || key === "pitch" || key === "roll";
const wholeTurns = (angle: number) => Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
const translation = (frame: Frame) =>
  /translate\(([-\d.]+) ([-\d.]+)\)/.exec(frame.transform)!.slice(1).map(Number);

/**
 * The rules every body's character keeps. Call it from the body's own test file, beside the
 * tests for what is special about that body.
 */
export function describeCharacterContract(body: AvatarBody): void {
  const character = CHARACTERS[body];
  const geometry = bodyGeometry(body);
  const reach = Math.max(OUTLINE_LIMIT, Math.max(...geometry.radii) + OUTLINE_GROWTH);

  describe(`${body} keeps the character contract`, () => {
    test("the outline stays finite, covers the face, and moves without jumps", () => {
      const outline = character.outline;
      if (!outline) return;
      const violations = new Violations();
      for (const flex of [-1, -0.5, 0, 0.5, 1]) {
        let previous: readonly number[] | null = null;
        for (let clock = 0; clock <= 24; clock += FRAME) {
          const base = bodyRadii(body, clock);
          const radii = outline(base, { clock, flex });
          violations.check(radii.length === base.length, () => `flex ${flex}: wrong sample count`);
          for (let i = 0; i < radii.length; i++) {
            const r = radii[i] ?? Number.NaN;
            // The eyes of a body with a face core stay in that core; the eyes of the other
            // bodies sit under the rest outline.
            const least = geometry.faceRadius ?? (base[i] ?? 0) * 0.9;
            violations.check(
              r >= least && r <= reach,
              () => `flex ${flex}, clock ${clock.toFixed(2)}, sample ${i}: radius ${r}`,
            );
            const step = Math.abs(r - (previous?.[i] ?? r));
            violations.check(
              step <= OUTLINE_STEP,
              () => `flex ${flex}, clock ${clock.toFixed(2)}, sample ${i}: jumps ${step}`,
            );
          }
          previous = radii;
        }
      }
      // Flex is a spring value, so the outline must follow it smoothly too.
      for (let flex = -1; flex < 1; flex += 0.02) {
        const base = bodyRadii(body, 0);
        const from = outline(base, { clock: 3, flex });
        const to = outline(base, { clock: 3, flex: flex + 0.02 });
        for (let i = 0; i < from.length; i++) {
          const step = Math.abs((to[i] ?? 0) - (from[i] ?? 0));
          violations.check(step <= 0.01, () => `flex ${flex.toFixed(2)}, sample ${i}: ${step}`);
        }
      }
      expect(violations.list.slice(0, 12)).toEqual([]);
    });

    test("its own motions stay in range and end at rest", () => {
      const violations = new Violations();
      for (const [name, spec] of Object.entries(character.motions ?? {})) {
        violations.check(
          spec.duration >= 0.3 && spec.duration <= 4,
          () => `${name}: duration ${spec.duration}`,
        );
        for (let i = 0; i <= 400; i++) {
          const delta = spec.delta(i / 400, { x: 0.5, y: -0.5 });
          for (const key of POSE_KEYS) {
            const value = delta[key] ?? 0;
            const limit = MOTION_LIMITS[key] ?? (angular(key) ? 20 : 1);
            violations.check(
              Number.isFinite(value) && Math.abs(value) <= limit,
              () => `${name} at ${i / 400}: ${key} is ${value}`,
            );
          }
          for (const open of [delta.openL ?? 1, delta.openR ?? 1])
            violations.check(open >= 0 && open <= 1, () => `${name} at ${i / 400}: eye ${open}`);
        }
        const end = spec.delta(1 - 1e-6, { x: 0.5, y: -0.5 });
        for (const key of POSE_KEYS) {
          const left = angular(key) ? wholeTurns(end[key] ?? 0) : Math.abs(end[key] ?? 0);
          const limit = key === "hop" || key === "x" ? 0.3 : 0.03;
          violations.check(left <= limit, () => `${name} ends with ${key} at ${end[key]}`);
        }
        for (const open of [end.openL ?? 1, end.openR ?? 1])
          violations.check(open >= 0.97, () => `${name} ends with an eye at ${open}`);
      }
      expect(violations.list.slice(0, 12)).toEqual([]);
    });

    test("its own moods keep the shared expression and stay calm when ambient is quiet", () => {
      const violations = new Violations();
      for (const mood of MOODS) {
        const own = character.moods?.[mood];
        if (!own) continue;
        for (const ambient of ["lively", ...QUIET] as const) {
          for (let t = 0; t <= 14; t += 0.05) {
            const shared = MOOD_TARGETS[mood](t, createNoise(7), ambient);
            const pose = own(
              MOOD_TARGETS[mood](t, createNoise(7), ambient),
              t,
              createNoise(7),
              ambient,
            );
            const at = `${mood}/${ambient} at ${t.toFixed(2)}`;
            for (const key of POSE_KEYS)
              violations.check(Number.isFinite(pose[key] ?? 0), () => `${at}: ${key} not finite`);
            violations.check(
              pose.eyeKind === shared.eyeKind && pose.particles === shared.particles,
              () => `${at}: changes the eyes or the particles of the mood`,
            );
            for (const key of ["squashX", "squashY"] as const) {
              const value = pose[key] ?? 1;
              violations.check(value >= 0.8 && value <= 1.2, () => `${at}: ${key} is ${value}`);
            }
            const scale = pose.scale ?? 1;
            violations.check(scale >= 0.9 && scale <= 1.1, () => `${at}: scale is ${scale}`);
            const hop = pose.hop ?? 0;
            violations.check(hop >= -4 && hop <= 10, () => `${at}: hop is ${hop}`);
            violations.check(Math.abs(pose.flex ?? 0) <= 1, () => `${at}: flex is ${pose.flex}`);
            if (ambient === "lively") continue;
            // Dense lists use quiet avatars: a body adds no hopping, rocking or travel there.
            violations.check(
              Math.abs(hop - (shared.hop ?? 0)) <= 0.5 &&
                Math.abs((pose.roll ?? 0) - (shared.roll ?? 0)) <= 0.03 &&
                Math.abs((pose.x ?? 0) - (shared.x ?? 0)) <= 0.5,
              () => `${at}: moves more than the shared quiet mood`,
            );
          }
        }
      }
      expect(violations.list.slice(0, 12)).toEqual([]);
    });

    test("its springs settle without ringing for long", () => {
      for (const [key, spring] of Object.entries(character.springs ?? {})) {
        const ratio = spring.damping / (2 * Math.sqrt(spring.stiffness));
        expect(`${key} stiffness ${spring.stiffness >= 30 && spring.stiffness <= 600}`).toBe(
          `${key} stiffness true`,
        );
        expect(`${key} damping ratio ${ratio >= 0.25 && ratio <= 1.5}`).toBe(
          `${key} damping ratio true`,
        );
      }
    });

    test("a quiet avatar that waits stays in its place", () => {
      const input: ControllerInput = {
        body,
        world: "floor",
        mood: "waiting",
        eyes: "round",
        ambient: "subtle",
        sleepAfter: 0,
        drowsyFor: 0,
        speaking: false,
        level: null,
      };
      // Long enough for several unprompted picks.
      for (const seed of [3, 21, 77]) {
        const avatar = new AvatarController(seed, input, 0);
        const xs: number[] = [];
        const ys: number[] = [];
        const rolls: number[] = [];
        for (let now = 0; now <= 60_000; now += 32) {
          const frame = avatar.frame(now, { lastActivity: now, look: null });
          const [x = 0, y = 0] = translation(frame);
          xs.push(x);
          ys.push(y);
          rolls.push(Number(/rotate\(([-\d.]+)\)/.exec(frame.transform)?.[1]));
        }
        const range = (values: number[]) => Math.max(...values) - Math.min(...values);
        expect(range(xs)).toBeLessThanOrEqual(3);
        expect(range(ys)).toBeLessThanOrEqual(1.5);
        expect(range(rolls)).toBeLessThanOrEqual(12);
      }
    });

    test("every mood and gesture draws valid frames that never jump", () => {
      const violations = new Violations();
      for (const world of WORLDS) {
        MOODS.forEach((mood, index) => {
          const input: ControllerInput = {
            body,
            world,
            mood,
            eyes: "round",
            ambient: "lively",
            sleepAfter: 0,
            drowsyFor: 0,
            speaking: false,
            level: null,
          };
          const avatar = new AvatarController(21, input, 0);
          let previous: Frame | null = null;
          for (let now = 0; now <= 9000; now += 16) {
            if (now === 496 || now === 4496) {
              const offset = now === 496 ? 0 : 5;
              avatar.play(AVAILABLE_GESTURES[(index + offset) % AVAILABLE_GESTURES.length]!, now);
            }
            const frame = avatar.frame(now, { lastActivity: now, look: null });
            const at = `${world}/${mood} at ${now}`;
            violations.check(
              pathExtent(frame.body) <= reach * BODY_RADIUS + 0.5,
              () => `${at}: body reaches ${pathExtent(frame.body)}`,
            );
            violations.check(frameMatrix(frame).every(Number.isFinite), () => `${at}: transform`);
            if (previous) {
              const [x = 0, y = 0] = translation(frame);
              const [px = 0, py = 0] = translation(previous);
              const moved = Math.hypot(x - px, y - py);
              violations.check(moved <= 5, () => `${at}: body jumps ${moved.toFixed(2)}`);
            }
            previous = frame;
          }
        });
      }
      expect(violations.list.slice(0, 12)).toEqual([]);
      // The sweep is long, and many test files run at once.
    }, 30_000);
  });
}
