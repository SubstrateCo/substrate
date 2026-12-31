import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { bump, clamp01, smoothstep, TAU } from "../math.ts";
import type { PoseDelta } from "../pose.ts";
import {
  ambient,
  defineCharacter,
  livelyPivot,
  rollOnFloor,
  scaleSquash,
  spinThen,
} from "./kit.ts";

// The egg rocks on its round base like a roly-poly toy. The contact point stays put, so the
// centre travels sideways by its height above the floor for each radian of roll.

/** How far a careful egg leaves the floor, in view units (the shared jump goes 16). */
const JUMP_HEIGHT = 8;
/** A hard shell gives very little. */
const SHELL_GIVE = 0.05;

/** A rock that starts upright, swings `cycles` times and dies away to upright at s = 1. */
const wobble = (s: number, size: number, cycles: number) =>
  size * Math.sin(TAU * cycles * clamp01(s)) * (1 - clamp01(s)) ** 2;

/** A firm squash: the shell flattens a little and widens a little less. */
const press = (amount: number): PoseDelta => ({
  squashY: -SHELL_GIVE * amount,
  squashX: SHELL_GIVE * 0.7 * amount,
});

/** A lively mood's roll becomes a rock on the base. Quiet moods keep the shared pose. */
const rocks = livelyPivot(rollOnFloor);

export const egg = defineCharacter({
  springs: {
    // Roll and travel share one spring so the centre stays over the rolling base.
    rollX: [150, 11],
    squash: [520, 40],
  },
  motions: {
    jump: {
      duration: 1.4,
      delta: (p) => {
        const crouch = p < 0.2 ? Math.sin((p / 0.2) * Math.PI) : 0;
        const air = p > 0.15 && p < 0.6 ? Math.sin(((p - 0.15) / 0.45) * Math.PI) : 0;
        const land = p > 0.6 && p < 0.75 ? Math.sin(((p - 0.6) / 0.15) * Math.PI) : 0;
        return {
          ...press(crouch + land),
          ...rollOnFloor(wobble((p - 0.6) / 0.4, 0.12, 2)),
          hop: JUMP_HEIGHT * air,
          gazeY: -0.3 * air,
        };
      },
    },
    // Taps from inside: three knocks while the shell trembles.
    wiggle: {
      duration: 1.3,
      delta: (p) => {
        const envelope = Math.sin(p * Math.PI) ** 2;
        const knock = bump(p, 0.3, 0.04) + bump(p, 0.48, 0.04) + bump(p, 0.66, 0.04);
        return {
          ...rollOnFloor(0.04 * Math.sin(TAU * 11 * p) * envelope),
          hop: 0.8 * knock,
          squashY: 0.03 * knock,
          eyeScale: 0.06 * knock,
        };
      },
    },
    // Lean out on the base, look, and swing back past upright before it stops.
    peek: {
      duration: 2,
      delta: (p) => {
        const out = smoothstep(0, 0.25, p) * (1 - smoothstep(0.55, 0.75, p));
        const lean = -0.34 * out + wobble((p - 0.65) / 0.35, 0.1, 1.5);
        return { ...rollOnFloor(lean), yaw: -0.5 * out, gazeX: -0.7 * out };
      },
    },
    poke: {
      duration: 1.2,
      delta: (p, params) => {
        const side = params.x >= 0 ? 1 : -1;
        return {
          ...rollOnFloor(wobble(p, 0.3 * side, 2.5)),
          ...press(bump(p, 0.04, 0.06)),
          ...pokeRecoil(p, params, { yaw: 0.3, pitch: 0.25, squeeze: 0.25 }),
        };
      },
    },
    settle: {
      duration: 0.9,
      delta: (p) => ({ ...rollOnFloor(wobble(p, 0.05, 2)), ...settleBlink(p, 0.2, 0.08) }),
    },
    slump: {
      duration: 1.4,
      delta: (p) => {
        // Tip over slowly, then swing back past upright and come to rest.
        const s = clamp01((p - 0.35) / 0.65);
        const lean =
          p < 0.35
            ? Math.sin((p / 0.35) * (Math.PI / 2))
            : Math.cos(TAU * 1.25 * s) * (1 - smoothstep(0, 1, s));
        return { ...rollOnFloor(0.13 * lean), ...press(0.6 * Math.sin(p * Math.PI)) };
      },
    },
    spinBounce: spinThen({
      spin: 0.7,
      after: 0.9,
      hop: 4,
      follow: (_s, phase) => ({
        ...rollOnFloor(wobble(phase, 0.14, 2)),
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
    happy: (shared, t, _noise, ambient) => {
      const pose = scaleSquash(shared, 0.4);
      if (ambient !== "lively") return pose;
      const placed = rollOnFloor(0.13 * Math.sin((t * TAU) / 1.1));
      return {
        ...pose,
        hop: (pose.hop ?? 0) * 0.3,
        roll: placed.roll,
        x: (pose.x ?? 0) + placed.x,
      };
    },
    surprised: (shared, t, _noise, ambient) => {
      const pose = scaleSquash(shared, 0.4);
      if (ambient !== "lively") return pose;
      // A smaller start, and the landing sets the shell rocking.
      const placed = rollOnFloor(wobble((t - 0.45) / 1.6, 0.1, 2.5));
      return {
        ...pose,
        hop: (pose.hop ?? 0) * 0.6,
        roll: placed.roll,
        x: (pose.x ?? 0) + placed.x,
      };
    },
    sorry: (shared) => scaleSquash(shared, 0.4),
  },
  ambient: {
    thinking: ambient([7, 12], ["wiggle"]),
  },
});
