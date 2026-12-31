import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { clamp, smoothstep, TAU } from "../math.ts";
import { drowsyDroop } from "../moods.ts";
import type { PoseDelta } from "../pose.ts";
import { ambient, defineCharacter, parabola, totalSeconds } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

/** Flex 1 drops the top by twice this and widens the low sides by about this. */
const POOL = 0.04;
/** A quiver that runs round the edge while the jelly is out of shape. */
const RIPPLE = 0.015;
const RIPPLE_SPEED = 5;
const RIPPLE_LOBES = 3;

// Flex above 0 pools: the top sinks and the low sides spread. Below 0 it stretches up.
// The shape is 0 at the bottom, so the blob keeps its place on the floor.
const weights = lazy(() => ({
  pool: profile((a) => Math.cos(2 * a) + Math.sin(a)),
  rippleSin: profile((a) => Math.sin(RIPPLE_LOBES * a)),
  rippleCos: profile((a) => Math.cos(RIPPLE_LOBES * a)),
}));

/** How jelly rings after one impact: it pools first, then swings past rest and decays. */
const JIGGLE_RATE = TAU * 2.4;
const JIGGLE_DECAY = 3.5;
const jiggle = (seconds: number) =>
  seconds <= 0 ? 0 : Math.sin(JIGGLE_RATE * seconds) * Math.exp(-JIGGLE_DECAY * seconds);

/** The body squashes with its pool, so the outline and the scale tell one story. */
const sag = (flex: number): PoseDelta => ({ flex, squashY: -0.18 * flex, squashX: 0.13 * flex });

const BOUNCES = [
  { height: 12, seconds: 0.5 },
  { height: 5, seconds: 0.34 },
  { height: 2, seconds: 0.24 },
];
const BOUNCE_SECONDS = totalSeconds(BOUNCES, 0.6);

const JUMP_SAG = 0.3;
const JUMP_AIR = 0.55;
const JUMP_SECONDS = 1.6;

export const blob = defineCharacter({
  outline(base, { clock, flex }, out) {
    if (flex === 0) return base;
    const { pool: poolWeight, rippleSin, rippleCos } = weights();
    const f = clamp(flex, -1, 1);
    const pool = POOL * f;
    const ripple = RIPPLE * Math.abs(f);
    const c = Math.cos(RIPPLE_SPEED * clock);
    const s = Math.sin(RIPPLE_SPEED * clock);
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
    jump: {
      duration: JUMP_SECONDS,
      delta(p) {
        const t = p * JUMP_SECONDS;
        if (t < JUMP_SAG) return sag(0.75 * Math.sin(((t / JUMP_SAG) * Math.PI) / 2));
        if (t < JUMP_SAG + JUMP_AIR) {
          const phase = (t - JUMP_SAG) / JUMP_AIR;
          const air = Math.sin(phase * Math.PI);
          const release = smoothstep(0, 0.25, phase);
          const arrive = smoothstep(0.7, 1, phase);
          // It leaves the floor stretched thin and rounds up again before it lands.
          const flex = 0.75 * (1 - release) - 0.6 * (release - arrive);
          return { ...sag(flex), hop: 14 * air, gazeY: -0.3 * air };
        }
        const landed = t - JUMP_SAG - JUMP_AIR;
        return sag(1.1 * jiggle(landed) * (1 - smoothstep(0.8, 1, p)));
      },
    },
    bounce: {
      duration: BOUNCE_SECONDS,
      delta(p) {
        const t = p * BOUNCE_SECONDS;
        let start = 0;
        let hop = 0;
        let flex = 0;
        for (const { height, seconds } of BOUNCES) {
          const share = height / 12;
          const phase = (t - start) / seconds;
          if (phase >= 0 && phase < 1) {
            const air = parabola(phase);
            hop = height * air;
            flex -= 0.3 * share * air;
          }
          flex += 0.9 * share * jiggle(t - start - seconds);
          start += seconds;
        }
        return { ...sag(flex * (1 - smoothstep(0.85, 1, p))), hop };
      },
    },
    wiggle: {
      duration: 1.2,
      delta: (p) => {
        const fade = 1 - p;
        // The jelly sloshes: shape swings fast, the lean follows slowly behind it.
        return {
          ...sag(0.6 * Math.sin(p * TAU * 4) * fade),
          roll: 0.12 * Math.sin(p * TAU * 2.5 - 0.6) * fade,
        };
      },
    },
    poke: {
      duration: 0.9,
      delta: (p, params) => ({
        ...sag(1.2 * jiggle(p * 0.9 + 0.04) * (1 - smoothstep(0.8, 1, p))),
        ...pokeRecoil(p, params, { squeeze: 0.35 }),
      }),
    },
    settle: {
      duration: 0.7,
      delta: (p) => {
        const plop = 0.5 * jiggle(p * 0.7) * (1 - smoothstep(0.75, 1, p));
        return { ...sag(plop), ...settleBlink(p, 0.25, 0.09) };
      },
    },
    slump: {
      duration: 1.2,
      delta: (p) => {
        // It melts down slowly and drains back up more slowly. Sorry pools on top of it.
        const melt = smoothstep(0, 0.35, p) * (1 - smoothstep(0.45, 1, p));
        return { ...sag(0.55 * melt), roll: 0.06 * melt };
      },
    },
  },
  moods: {
    happy(shared) {
      // Read the shared hop back out, so the jelly stretches in the air and pools on landing.
      const hop = shared.hop ?? 0;
      const land = (1 + hop * 0.006 - (shared.squashY ?? 1)) / 0.08;
      return { ...shared, flex: 0.7 * land - 0.05 * hop };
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
