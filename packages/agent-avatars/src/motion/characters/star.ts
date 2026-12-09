import { bodyGeometry } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOTIONS, type Motion, type MotionSpec } from "../gestures/gestures.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { profile } from "./profile.ts";

const TAU = Math.PI * 2;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;
const easeInOutSine = (x: number) => -(Math.cos(Math.PI * x) - 1) / 2;
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/** How far a tip grows at flex 1 and shrinks at flex -1, in body radii. */
const FLARE = 0.09;
const TUCK = 0.2;
/** How far the travelling twinkle lengthens the tip it passes. */
const TWINKLE = 0.05;
/** Seconds for the twinkle to pass all five points once, at tempo 1. */
const TWINKLE_SECONDS = 2.5;
/** The top tip, where the twinkle starts. */
const TOP = -Math.PI / 2;

const REST = bodyGeometry("star").radii;
const VALLEY = Math.min(...REST);
const PEAK = Math.max(...REST);
/** 1 at the tips and 0 in the valleys, so the valleys and the face core never move. */
const TIP = REST.map((r) => ((r - VALLEY) / (PEAK - VALLEY)) ** 1.5);
const ANGLE = profile((angle) => angle);
const out = Array.from<number>({ length: REST.length });

/** A shared motion with the star's points added: `flex` must be 0 at the end. */
const flared = (name: Motion, flex: (p: number) => number): MotionSpec => ({
  duration: MOTIONS[name].duration,
  delta: (p, params) => ({ ...MOTIONS[name].delta(p, params), flex: flex(p) }),
});

/** The star shoots up and out with a lean and a streak, then drifts back to its place. */
function shoot(p: number): PoseDelta {
  if (p < 0.3) {
    const s = easeOutCubic(p / 0.3);
    const streak = Math.sin((p / 0.3) * Math.PI);
    return {
      x: 14 * s,
      hop: 7 * s,
      roll: 0.4 * streak,
      squashX: 0.14 * streak,
      squashY: -0.1 * streak,
      flex: 0.7 * streak,
      gazeX: 0.6 * streak,
    };
  }
  const q = easeInOutSine((p - 0.3) / 0.7);
  const drift = Math.sin(q * Math.PI);
  return { x: 14 * (1 - q), hop: 7 * (1 - q), roll: -0.12 * drift, gazeX: -0.4 * drift };
}

/** The share of the cartwheel spent turning; the rest is a skip back to its place. */
const TURNING = 0.72;
const CARTWHEEL_TRAVEL = 12;
/** How low the star reaches below its centre at rest, standing on two legs. */
const STANDING = Math.max(...REST.map((r, i) => r * Math.sin(ANGLE[i] ?? 0)));

/** How far the star must rise, in view units, so its lowest point stays on the floor when turned. */
function lift(turn: number): number {
  let lowest = STANDING;
  for (let i = 0; i < REST.length; i++)
    lowest = Math.max(lowest, (REST[i] ?? 0) * Math.sin((ANGLE[i] ?? 0) + turn));
  return (lowest - STANDING) * BODY_RADIUS;
}

/**
 * A whole clockwise turn, one fifth at a time: the star vaults over a point and lands on the
 * next pair of legs, travelling right with the turn. Then it skips back with a sparkle.
 */
function cartwheel(p: number): PoseDelta {
  if (p < TURNING) {
    const steps = (p / TURNING) * 5;
    const step = Math.min(4, Math.floor(steps));
    const s = steps - step;
    const turned = (step + easeInOutSine(s)) / 5;
    return {
      roll: turned * TAU,
      x: CARTWHEEL_TRAVEL * turned,
      hop: lift(turned * TAU) + 2.5 * Math.sin(s * Math.PI),
      flex: 0.25 * Math.sin(s * Math.PI),
    };
  }
  const q = (p - TURNING) / (1 - TURNING);
  const skip = Math.sin(q * Math.PI);
  return {
    roll: TAU,
    x: CARTWHEEL_TRAVEL * (1 - easeInOutSine(q)),
    hop: 5 * skip,
    flex: 0.6 * skip,
    gazeX: -0.4 * skip,
  };
}

export const star: BodyCharacter = {
  // A twinkle runs from point to point; flex flares all five at once or tucks them in.
  outline(base, { clock, flex }) {
    const reach = flex >= 0 ? FLARE * flex : TUCK * flex;
    const phase = TOP + (clock / TWINKLE_SECONDS) * TAU;
    for (let i = 0; i < base.length; i++) {
      const spot = ((1 + Math.cos((ANGLE[i] ?? 0) - phase)) / 2) ** 4;
      out[i] = (base[i] ?? 0) + (TIP[i] ?? 0) * (reach + TWINKLE * spot);
    }
    return out;
  },
  tempo: {
    waiting: 0.6,
    listening: 0.6,
    reading: 0.5,
    writing: 0.5,
    focused: 0.4,
    thinking: 0.7,
    sorry: 0.4,
    drowsy: 0.3,
    asleep: 0,
    happy: 1.6,
    love: 1.3,
    surprised: 2,
    dizzy: 2.4,
  },
  // Light and springy: points twang, the body lands with a little rebound.
  springs: {
    flex: { stiffness: 260, damping: 14 },
    hop: { stiffness: 520, damping: 26 },
    squashX: { stiffness: 420, damping: 14 },
    squashY: { stiffness: 420, damping: 14 },
  },
  motions: {
    // Points tuck in on the crouch and burst out at the top.
    jump: flared("jump", (p) =>
      p < 0.18
        ? -0.5 * Math.sin(((p / 0.18) * Math.PI) / 2)
        : -0.5 + 1.4 * smoothstep(0.18, 0.4, p) - 0.9 * smoothstep(0.45, 0.8, p),
    ),
    // A sparkle as the eye shuts: "ting".
    wink: flared("wink", (p) => 0.6 * bump(p, 0.3, 0.08) * (1 - smoothstep(0.6, 0.8, p))),
    spin: flared("spin", (p) => 0.6 * Math.sin(p * Math.PI) ** 2),
    // A flinch: the points pull in, then twang back out.
    poke: flared("poke", (p) => -0.8 * Math.cos(p * TAU * 1.5) * (1 - p) ** 2),
    // A shimmer: the points throb and the body sways less than the shared wiggle.
    wiggle: {
      duration: 1,
      delta: (p) => {
        const fade = 1 - p;
        return {
          roll: Math.sin(p * TAU * 2) * 0.1 * fade,
          flex: Math.sin(p * TAU * 5) * 0.6 * fade,
        };
      },
    },
    swoop: { duration: 2, delta: shoot },
    flip: { duration: 2, delta: cartwheel },
  },
  moods: {
    happy: (shared) => ({ ...shared, flex: 0.35 + 0.08 * (shared.hop ?? 0) }),
    love(shared, t, _noise, ambient) {
      const p = (t % 1.1) / 1.1;
      const beat = ambient === "lively" ? bump(p, 0.08, 0.06) + 0.6 * bump(p, 0.28, 0.06) : 0;
      return { ...shared, flex: 0.2 + 0.45 * beat };
    },
    surprised: (shared, t) => ({
      ...shared,
      flex: 0.3 + 0.6 * (t < 0.45 ? Math.sin((t / 0.45) * Math.PI) : 0),
    }),
    sorry: (shared) => ({ ...shared, flex: -0.5 }),
    drowsy: (shared) => ({ ...shared, flex: -0.45 * (((shared.pitch ?? 0.05) - 0.05) / 0.22) }),
    asleep: (shared) => ({ ...shared, flex: -0.4 }),
  },
  ambient: {
    happy: {
      every: [4, 8],
      picks: [
        { motion: "spinBounce" },
        { motion: "flip" },
        { motion: "wink" },
        { motion: "wiggle" },
      ],
    },
  },
};
