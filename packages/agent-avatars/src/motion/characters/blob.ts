import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { clamp, ring, smoothstep, TAU, window, wobble } from "../math.ts";
import { drowsyDroop, happyCycle } from "../moods.ts";
import type { PoseDelta } from "../pose.ts";
import { ambient, bounceSeries, defineCharacter, motion, totalSeconds } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

// Pool weight is 0 at the bottom so the blob keeps its place on the floor; ripple tables stay cached for the trig budget.
const weights = lazy(() => ({
  pool: profile((a) => Math.cos(2 * a) + Math.sin(a)),
  rippleSin: profile((a) => Math.sin(3 * a)),
  rippleCos: profile((a) => Math.cos(3 * a)),
}));

const jiggle = (seconds: number) => ring(seconds, 2.4, 3.5);
const sag = (flex: number): PoseDelta => ({ flex, squashY: -0.18 * flex, squashX: 0.13 * flex });

const BOUNCES = [
  { height: 12, seconds: 0.5 },
  { height: 5, seconds: 0.34 },
  { height: 2, seconds: 0.24 },
];
const BOUNCE_SECONDS = totalSeconds(BOUNCES, 0.6);
const bounceAt = bounceSeries(BOUNCES, {
  air: ({ height }, { air }) => ({ flex: -0.3 * (height / 12) * air }),
  land: ({ height }, after) => 0.9 * (height / 12) * jiggle(after),
  finish: (impact, pose, seconds) =>
    sag(((pose.flex ?? 0) + impact) * (1 - smoothstep(0.85, 1, seconds / BOUNCE_SECONDS))),
});

export const blob = defineCharacter({
  outline(base, { clock, flex }, out) {
    if (flex === 0) return base;
    const { pool: poolWeight, rippleSin, rippleCos } = weights();
    const f = clamp(flex, -1, 1);
    const pool = 0.04 * f;
    const ripple = 0.015 * Math.abs(f);
    const c = Math.cos(5 * clock);
    const s = Math.sin(5 * clock);
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const wave = (rippleSin[i] ?? 0) * c - (rippleCos[i] ?? 0) * s;
      target[i] = (base[i] ?? 0) * (1 + pool * (poolWeight[i] ?? 0) + ripple * wave);
    }
    return target;
  },
  tempo: { happy: 1.3, dizzy: 1.5, drowsy: 0.5, asleep: 0 },
  springs: {
    squash: [160, 9],
    flex: [90, 6],
    roll: [70, 8],
    x: [70, 12],
    hop: [300, 22],
    scale: [120, 9],
  },
  motions: {
    jump: motion(1.6, (p) => {
      const t = p * 1.6;
      if (t < 0.3) return sag(0.75 * Math.sin(((t / 0.3) * Math.PI) / 2));
      if (t < 0.85) {
        const phase = (t - 0.3) / 0.55;
        const air = Math.sin(phase * Math.PI);
        const release = smoothstep(0, 0.25, phase);
        const arrive = smoothstep(0.7, 1, phase);
        const flex = 0.75 * (1 - release) - 0.6 * (release - arrive);
        return { ...sag(flex), hop: 14 * air, gazeY: -0.3 * air };
      }
      return sag(1.1 * jiggle(t - 0.85) * (1 - smoothstep(0.8, 1, p)));
    }),
    bounce: motion(BOUNCE_SECONDS, (p) => bounceAt(p * BOUNCE_SECONDS)),
    wiggle: motion(1.2, (p) => ({
      ...sag(0.6 * wobble(p, 4)),
      roll: 0.12 * Math.sin(p * TAU * 2.5 - 0.6) * (1 - p),
    })),
    poke: motion(0.9, (p, params) => ({
      ...sag(1.2 * jiggle(p * 0.9 + 0.04) * (1 - smoothstep(0.8, 1, p))),
      ...pokeRecoil(p, params, { squeeze: 0.35 }),
    })),
    settle: motion(0.7, (p) => ({
      ...sag(0.5 * jiggle(p * 0.7) * (1 - smoothstep(0.75, 1, p))),
      ...settleBlink(p, 0.25, 0.09),
    })),
    slump: motion(1.2, (p) => {
      const melt = window(p, 0, 0.35, 0.45, 1);
      return { ...sag(0.55 * melt), roll: 0.06 * melt };
    }),
  },
  moods: {
    happy(shared, t, _noise, level) {
      if (level !== "lively") return { ...shared, flex: -0.05 * (shared.hop ?? 0) };
      const { air, land } = happyCycle(t);
      return { ...shared, flex: 0.7 * land - 0.3 * air };
    },
    surprised: (shared) => ({ ...shared, flex: -0.07 * (shared.hop ?? 0) }),
    sorry: 0.45,
    drowsy: (shared) => ({ ...shared, flex: 0.1 + 0.35 * drowsyDroop(shared) }),
    asleep: 0.55,
    dizzy: (shared, t) => ({ ...shared, flex: 0.4 * Math.sin(t * 3.2 - 1.2) }),
  },
  ambient: {
    waiting: ambient(
      [6, 12],
      ["wink", "lookAround", { channel: "flex", velocity: 2.5 }],
      ["swoop", "flip"],
    ),
    confused: ambient(
      [2.6, 4.2],
      [
        { channel: "roll", velocity: 1.4 },
        { channel: "roll", velocity: -1.4 },
        { channel: "flex", velocity: 3.5 },
      ],
    ),
  },
});
