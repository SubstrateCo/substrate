import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { arch, bump, clamp01, smoothstep, TAU, window, wobble } from "../math.ts";
import type { PoseDelta } from "../pose.ts";
import type { MoodAdjust } from "./character.ts";
import {
  ambient,
  defineCharacter,
  livelyPivot,
  motion,
  rigid,
  rollOnFloor,
  spinThen,
} from "./kit.ts";

const sway = (s: number, size: number, cycles: number) => size * wobble(clamp01(s), cycles, 2);
const press = (amount: number): PoseDelta => ({ squashY: -0.05 * amount, squashX: 0.035 * amount });

const rocks = livelyPivot(rollOnFloor);
const stiff = rigid(0.4);
const firmRock =
  (hopScale: number, roll: (t: number) => number): MoodAdjust =>
  (shared, t, noise, level) => {
    const pose = stiff(shared, t, noise, level);
    if (level !== "lively") return pose;
    const placed = rollOnFloor(roll(t));
    return {
      ...pose,
      hop: (pose.hop ?? 0) * hopScale,
      roll: placed.roll,
      x: (pose.x ?? 0) + placed.x,
    };
  };

export const egg = defineCharacter({
  springs: {
    // Roll and travel share one spring so the centre stays over the rolling base.
    rollX: [150, 11],
    squash: [520, 40],
  },
  motions: {
    jump: motion(1.4, (p) => {
      const air = arch(p, 0.15, 0.6);
      return {
        ...press(arch(p, 0, 0.2) + arch(p, 0.6, 0.75)),
        ...rollOnFloor(sway((p - 0.6) / 0.4, 0.12, 2)),
        hop: 8 * air,
        gazeY: -0.3 * air,
      };
    }),
    wiggle: motion(1.3, (p) => {
      const knock = bump(p, 0.3, 0.04) + bump(p, 0.48, 0.04) + bump(p, 0.66, 0.04);
      return {
        ...rollOnFloor(0.04 * Math.sin(TAU * 11 * p) * Math.sin(p * Math.PI) ** 2),
        hop: 0.8 * knock,
        squashY: 0.03 * knock,
        eyeScale: 0.06 * knock,
      };
    }),
    peek: motion(2, (p) => {
      const out = window(p, 0, 0.25, 0.55, 0.75);
      return {
        ...rollOnFloor(-0.34 * out + sway((p - 0.65) / 0.35, 0.1, 1.5)),
        yaw: -0.5 * out,
        gazeX: -0.7 * out,
      };
    }),
    poke: motion(1.2, (p, params) => ({
      ...rollOnFloor(sway(p, 0.3 * (params.x >= 0 ? 1 : -1), 2.5)),
      ...press(bump(p, 0.04, 0.06)),
      ...pokeRecoil(p, params, { yaw: 0.3, pitch: 0.25, squeeze: 0.25 }),
    })),
    settle: motion(0.9, (p) => ({
      ...rollOnFloor(sway(p, 0.05, 2)),
      ...settleBlink(p, 0.2, 0.08),
    })),
    slump: motion(1.4, (p) => {
      const s = clamp01((p - 0.35) / 0.65);
      const lean =
        p < 0.35
          ? Math.sin((p / 0.35) * (Math.PI / 2))
          : Math.cos(TAU * 1.25 * s) * (1 - smoothstep(0, 1, s));
      return { ...rollOnFloor(0.13 * lean), ...press(0.6 * Math.sin(p * Math.PI)) };
    }),
    spinBounce: spinThen({
      spin: 0.7,
      after: 0.9,
      hop: 4,
      follow: (_s, phase) => ({
        ...rollOnFloor(sway(phase, 0.14, 2)),
        ...press(bump(phase, 0, 0.08)),
      }),
    }),
  },
  moods: {
    waiting: rocks,
    thinking: rocks,
    confused: rocks,
    drowsy: rocks,
    love: rocks,
    dizzy: livelyPivot(rollOnFloor, { replace: true }),
    happy: firmRock(0.3, (t) => 0.13 * Math.sin((t * TAU) / 1.1)),
    surprised: firmRock(0.6, (t) => sway((t - 0.45) / 1.6, 0.1, 2.5)),
    sorry: stiff,
  },
  ambient: {
    thinking: ambient([7, 12], ["wiggle"]),
  },
});
