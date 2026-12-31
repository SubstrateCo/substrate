import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { clamp, shortAngle, smoothstep, TAU, window } from "../math.ts";
import type { PoseDelta } from "../pose.ts";
import { ambient, defineCharacter, motion, peekMotion, spinThen, whenLively } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

/** Seconds for the billow to pass once along the top. */
export const BILLOW_PERIOD = 6;

const DEG = Math.PI / 180;
const BUMPS = [
  { at: 182, half: 42, lag: 0 },
  { at: 255, half: 58, lag: 1.2 },
  { at: 358, half: 46, lag: 2.4 },
] as const;

// Flat base stays pinned (weight 0 where sin(angle) >= 0.7); bumps swell left-to-right.
const bumpWeights = lazy(() => {
  const weights = BUMPS.map(({ at, half }) =>
    profile((angle) => {
      const d = Math.abs(shortAngle(angle - at * DEG)) / (half * DEG);
      return d < 1
        ? Math.cos((d * Math.PI) / 2) ** 2 * (1 - smoothstep(0.35, 0.7, Math.sin(angle)))
        : 0;
    }),
  );
  const puffed = profile((_, i) =>
    Math.min(
      1,
      weights.reduce((sum, w) => sum + (w[i] ?? 0), 0),
    ),
  );
  return { w0: weights[0]!, w1: weights[1]!, w2: weights[2]!, puffed };
});

function bob(p: number, height: number, cycles: number): PoseDelta {
  const rise = ((1 - Math.cos(p * TAU * cycles)) / 2) * (1 - p);
  return { hop: height * rise, flex: 0.35 * rise };
}

export const cloud = defineCharacter({
  outline(base, { clock, flex }, out) {
    const { w0, w1, w2, puffed } = bumpWeights();
    const phase = (clock / BILLOW_PERIOD) * TAU;
    const s0 = 0.035 * Math.sin(phase - BUMPS[0].lag);
    const s1 = 0.035 * Math.sin(phase - BUMPS[1].lag);
    const s2 = 0.035 * Math.sin(phase - BUMPS[2].lag);
    const puff = 0.055 * clamp(flex, -1, 1);
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const lift =
        (puffed[i] ?? 0) * puff + (w0[i] ?? 0) * s0 + (w1[i] ?? 0) * s1 + (w2[i] ?? 0) * s2;
      target[i] = (base[i] ?? 0) * (1 + lift);
    }
    return target;
  },
  tempo: {
    focused: 0.4,
    reading: 0.6,
    listening: 0.7,
    writing: 0.8,
    sorry: 0.5,
    drowsy: 0.5,
    asleep: 0.3,
    searching: 1.2,
    love: 1.3,
    thinking: 1.4,
    working: 1.6,
    happy: 1.8,
    dizzy: 2.5,
  },
  springs: {
    x: [60, 14],
    hop: [70, 14],
    roll: [50, 12],
    squash: [120, 16],
    scale: [80, 15],
    flex: [40, 10],
  },
  motions: {
    jump: motion(1.6, (p) => {
      const up = window(p, 0.05, 0.45, 0.6, 1);
      return { hop: 12 * up, flex: 0.6 * up, gazeY: -0.3 * up };
    }),
    bounce: motion(2, (p) => bob(p, 8, 2)),
    spinBounce: spinThen({
      spin: 0.7,
      after: 1.1,
      spinDelta: (s) => ({ yaw: TAU * smoothstep(0, 1, s), hop: 3 * Math.sin(s * Math.PI) }),
      follow: (_s, phase) => ({ yaw: TAU, ...bob(phase, 5, 1) }),
    }),
    peek: peekMotion((e) => ({ x: -12 * e, hop: -2 * e, flex: -0.4 * e })),
    wiggle: motion(1.6, (p) => {
      const puff = Math.sin(p * Math.PI * 3) ** 2 * (1 - p);
      return {
        flex: 0.6 * puff,
        squashX: 0.04 * puff,
        x: 1.5 * Math.sin(p * TAU) * Math.sin(p * Math.PI),
      };
    }),
    poke: motion(0.9, (p, params) => {
      const dent = Math.cos(p * TAU) * (1 - p) ** 2;
      return {
        squashY: -0.12 * dent,
        squashX: 0.09 * dent,
        flex: -0.7 * dent,
        ...pokeRecoil(p, params),
      };
    }),
    settle: motion(0.7, (p) => {
      const dip = Math.sin(p * Math.PI);
      return {
        squashY: -0.06 * dip,
        squashX: 0.05 * dip,
        flex: -0.3 * dip,
        hop: -dip,
        ...settleBlink(p),
      };
    }),
    slump: motion(1.2, (p) => {
      const sag = window(p, 0, 0.35, 0.5, 1);
      return { squashY: -0.1 * sag, squashX: 0.08 * sag, flex: -0.9 * sag, hop: -2 * sag };
    }),
  },
  moods: {
    thinking: whenLively((shared, t) => {
      const drift = Math.sin(t * 1.1);
      return { ...shared, x: 2.5 * drift, roll: (shared.roll ?? 0) - 0.1 * drift, flex: 0.15 };
    }, 0.15),
    focused: -0.2,
    happy: whenLively(
      (shared, t) => ({
        ...shared,
        hop: 4 + 2 * Math.sin((t * TAU) / 2.2),
        x: 3 * Math.sin((t * TAU) / 4.4),
        roll: 0.4 * (shared.roll ?? 0),
        squashX: 1,
        squashY: 1,
        flex: 0.5,
      }),
      0.5,
    ),
    love: 0.7,
    surprised: (shared, t) => ({ ...shared, flex: 0.4 + 0.6 * Math.exp(-1.5 * t) }),
    sorry: whenLively(
      (shared) => ({ ...shared, hop: -3.5, squashX: 1.08, squashY: 0.92, flex: -0.8 }),
      { squashX: 1.08, squashY: 0.92, flex: -0.8 },
    ),
    dizzy: (shared, t) => ({ ...shared, flex: 0.5 * Math.sin(t * 2.1) }),
    asleep: { squashX: 1.04, squashY: 0.96, flex: -0.4 },
  },
  ambient: {
    waiting: ambient([6, 12], ["wink", "lookAround", "wiggle"], ["swoop", "flip"]),
  },
});
