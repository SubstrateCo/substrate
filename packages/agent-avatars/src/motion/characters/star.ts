import { bodyGeometry } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOTIONS, type Motion, type MotionSpec } from "../gestures/gestures.ts";
import { bump, easeInOutSine, easeOutCubic, smoothstep, TAU } from "../math.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { lazy, profile } from "./profile.ts";

/** How far a tip grows at flex 1 and shrinks at flex -1, in body radii. */
const FLARE = 0.09;
const TUCK = 0.2;
/** How far the travelling twinkle lengthens the tip it passes. */
const TWINKLE = 0.05;
/** Seconds for the twinkle to pass all five points once, at tempo 1. */
const TWINKLE_SECONDS = 2.5;
/** The top tip, where the twinkle starts. */
const TOP = -Math.PI / 2;

const starProfile = lazy(() => {
  const rest = bodyGeometry("star").radii;
  const valley = Math.min(...rest);
  const peak = Math.max(...rest);
  /** 1 at the tips and 0 in the valleys, so the valleys and the face core never move. */
  const tip = rest.map((r) => ((r - valley) / (peak - valley)) ** 1.5);
  const cos = profile((a) => Math.cos(a));
  const sin = profile((a) => Math.sin(a));
  const x = rest.map((r, i) => r * (cos[i] ?? 0));
  const y = rest.map((r, i) => r * (sin[i] ?? 0));
  /** How low the star reaches below its centre at rest, standing on two legs. */
  const standing = Math.max(...y);
  const out = Array.from<number>({ length: rest.length });
  return { tip, cos, sin, x, y, standing, out };
});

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

/** How far the star must rise, in view units, so its lowest point stays on the floor when turned. */
function lift(turn: number): number {
  const { x, y, standing } = starProfile();
  const cosTurn = Math.cos(turn);
  const sinTurn = Math.sin(turn);
  let lowest = standing;
  for (let i = 0; i < y.length; i++)
    lowest = Math.max(lowest, (y[i] ?? 0) * cosTurn + (x[i] ?? 0) * sinTurn);
  return (lowest - standing) * BODY_RADIUS;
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
    const { cos, sin, tip, out } = starProfile();
    const reach = flex >= 0 ? FLARE * flex : TUCK * flex;
    const phase = TOP + (clock / TWINKLE_SECONDS) * TAU;
    const cosPhase = Math.cos(phase);
    const sinPhase = Math.sin(phase);
    for (let i = 0; i < base.length; i++) {
      const half = (1 + (cos[i] ?? 0) * cosPhase + (sin[i] ?? 0) * sinPhase) * 0.5;
      const half2 = half * half;
      out[i] = (base[i] ?? 0) + (tip[i] ?? 0) * (reach + TWINKLE * half2 * half2);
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
