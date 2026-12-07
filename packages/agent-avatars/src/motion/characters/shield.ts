import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { profile } from "./profile.ts";

const TAU = Math.PI * 2;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
/** A bell over the angular distance between two angles. */
const near = (angle: number, center: number, width: number) =>
  Math.exp(-((Math.atan2(Math.sin(angle - center), Math.cos(angle - center)) / width) ** 2));

/**
 * How far a full brace moves each sample: the lower flanks widen into a stance and the point
 * draws up. The top corners already reach the outline limit, so they stay put.
 */
const FLANK = 0.06;
const FLANK_ANGLE = Math.PI / 9;
const POINT = 0.05;
const BRACE = profile(
  (a) =>
    FLANK * (near(a, FLANK_ANGLE, 0.55) + near(a, Math.PI - FLANK_ANGLE, 0.55)) -
    POINT * near(a, Math.PI / 2, 0.4),
);
/** Motions add to the mood's flex; the outline caps their sum to stay within 10% of rest. */
const FLEX_CAP = 1.5;

/** The pride a happy or loving shield carries in its shoulders. */
const PROUD = 0.4;
/** The hum after a hit: fast, short, and on the outline rather than the squash. */
const RING_CYCLES = 5;

const ring = (p: number, decay: number) => Math.sin(p * TAU * RING_CYCLES) * Math.exp(-decay * p);

/** A firm landing in `u` from 0 to 1: one short squash, a brace that holds, then eases. */
function plant(u: number, size = 1): PoseDelta {
  const impact = u < 0.3 ? Math.sin((u / 0.3) * Math.PI) : 0;
  const brace = smoothstep(0, 0.1, u) * (1 - smoothstep(0.35, 1, u));
  return {
    squashY: -0.06 * impact * size,
    squashX: 0.04 * impact * size,
    flex: (0.6 * brace + 0.25 * ring(u, 6)) * size,
  };
}

/** A heavy hop: no stretch in the air, so it reads as a lifted weight. */
const lift = (q: number, height: number) => height * 4 * q * (1 - q);

export const shield: BodyCharacter = {
  outline(base, { flex }) {
    const f = Math.min(FLEX_CAP, Math.max(-FLEX_CAP, flex));
    return base.map((r, i) => r * (1 + f * (BRACE[i] ?? 0)));
  },

  springs: {
    squashX: { stiffness: 520, damping: 40 },
    squashY: { stiffness: 520, damping: 40 },
    roll: { stiffness: 160, damping: 22 },
    x: { stiffness: 150, damping: 22 },
    hop: { stiffness: 600, damping: 40 },
    flex: { stiffness: 320, damping: 32 },
  },

  motions: {
    // A block: it meets the hit with a short move, holds, and rings.
    poke: {
      duration: 0.6,
      delta: (p, { x, y }) => {
        const block = smoothstep(0, 0.12, p) * (1 - smoothstep(0.4, 0.9, p));
        return {
          x: x * 3 * block,
          yaw: x * 0.25 * block,
          pitch: y * 0.2 * block,
          squashX: 0.04 * block,
          squashY: -0.04 * block,
          flex: 0.5 * block + 0.45 * ring(p, 5),
          roll: 0.015 * ring(p, 5),
          eyeKind: p < 0.5 ? "squeeze" : undefined,
        };
      },
    },
    jump: {
      duration: 1,
      delta: (p) => {
        if (p < 0.15) {
          const s = Math.sin(((p / 0.15) * Math.PI) / 2);
          return { squashY: -0.07 * s, squashX: 0.05 * s, flex: 0.4 * s };
        }
        if (p < 0.65) {
          const q = (p - 0.15) / 0.5;
          const release = 1 - smoothstep(0, 0.2, q);
          return {
            hop: lift(q, 12),
            squashY: -0.07 * release,
            squashX: 0.05 * release,
            flex: 0.4 * release,
            gazeY: -0.25 * Math.sin(q * Math.PI),
          };
        }
        return plant((p - 0.65) / 0.35);
      },
    },
    // Two heavy steps in place, each planted, in place of a rubber bounce.
    bounce: {
      duration: 1.2,
      delta: (p) => {
        if (p < 0.35) return { hop: lift(p / 0.35, 7) };
        if (p < 0.55) return plant((p - 0.35) / 0.2, 0.7);
        if (p < 0.75) return { hop: lift((p - 0.55) / 0.2, 3) };
        return plant((p - 0.75) / 0.25, 0.4);
      },
    },
    // It teeters on its point and stops square, with no squish.
    wiggle: {
      duration: 1,
      delta: (p) => ({ roll: 0.14 * Math.sin(p * TAU * 2) * (1 - p) }),
    },
    spinBounce: {
      duration: 1.6,
      delta: (p) => {
        const t = p * 1.6;
        if (t < 0.8) {
          return { yaw: easeInOutCubic(t / 0.8) * TAU, hop: Math.sin((t / 0.8) * Math.PI) * 5 };
        }
        return plant((t - 0.8) / 0.8, 0.8);
      },
    },
    // It plants itself instead of dipping and popping.
    settle: {
      duration: 0.5,
      delta: (p) => {
        const blink = 1 - 0.95 * Math.exp(-(((p - 0.3) / 0.11) ** 2));
        return { ...plant(p, 0.6), openL: blink, openR: blink };
      },
    },
    // It snaps to attention: stands tall with its guard up, then eases.
    wake: {
      duration: 0.8,
      delta: (p) => {
        const up = smoothstep(0, 0.15, p) * (1 - smoothstep(0.45, 1, p));
        return {
          hop: 3 * up,
          squashY: 0.06 * up,
          squashX: -0.03 * up,
          flex: 0.5 * up,
          eyeScale: 0.3 * (1 - p),
          eyeOpen: 0.2 * (1 - p),
        };
      },
    },
    // The guard lowers: the shoulders draw in and it leans a little.
    slump: {
      duration: 0.9,
      delta: (p) => {
        const sag = Math.sin(p * Math.PI);
        return { roll: 0.06 * sag, flex: -0.4 * sag, squashY: -0.04 * sag * (1 - p) };
      },
    },
  },

  moods: {
    // At attention: it stands a little taller and sways less.
    waiting: (shared) => ({
      ...shared,
      roll: (shared.roll ?? 0) * 0.5,
      squashY: 1.015,
      squashX: 0.99,
    }),
    focused: (shared) => ({ ...shared, flex: 0.25 }),
    sorry: (shared) => ({ ...shared, flex: -0.5 }),
    // A proud lift that holds, not a giddy bounce.
    happy: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return { ...shared, flex: PROUD * 0.75 };
      return {
        ...shared,
        hop: (3 + 1.2 * Math.sin((t * TAU) / 2.4)) * smoothstep(0, 0.6, t),
        squashY: 1.04,
        squashX: 0.98,
        roll: 0.03 * Math.sin((t * TAU) / 3.8),
        flex: PROUD,
      };
    },
    love: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return { ...shared, flex: PROUD * 0.6 };
      return {
        ...shared,
        hop: 2 + 0.6 * Math.sin(t * 1.4),
        roll: (shared.roll ?? 0) * 0.3,
        flex: PROUD * 0.6,
      };
    },
    // The guard snaps up and holds, then eases to a ready brace.
    surprised: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return { ...shared, flex: 0.4 };
      const rise = smoothstep(0, 0.12, t);
      return {
        ...shared,
        hop: 5 * rise * (1 - smoothstep(0.5, 1.4, t)),
        squashY: 1 + 0.06 * rise,
        squashX: 1 - 0.03 * rise,
        flex: rise * (0.4 + 0.5 * (1 - smoothstep(0.3, 1.2, t))),
      };
    },
    // It teeters on its point in place instead of wandering.
    dizzy: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return shared;
      return { ...shared, roll: 0.24 * Math.sin(t * 2.2), x: 0 };
    },
  },

  ambient: {
    // A sentry scans; it does not wink.
    waiting: {
      every: [7, 13],
      picks: [{ motion: "lookAround" }, { motion: "lookAround" }, { motion: "nod" }],
      space: [{ motion: "swoop" }],
    },
  },
};
