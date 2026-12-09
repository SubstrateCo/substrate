import type { AmbientLevel } from "../../config/presets.ts";
import { PROFILE_SAMPLES } from "../../geometry/bodies.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter, OutlineState } from "./character.ts";
import { profile } from "./profile.ts";

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lively = (ambient: AmbientLevel) => ambient === "lively";

/** Seconds for the billow to pass once along the top. */
export const BILLOW_PERIOD = 6;
/** How far the billow lifts a bump, as a share of its radius. */
const BILLOW = 0.035;
/** How far a whole-cloud puff (flex 1) lifts the bumps. */
const PUFF = 0.055;

/** The bumps from left to right: centre angle, half width, and lag in the billow. */
const BUMPS = [
  { at: 182, half: 42, lag: 0 },
  { at: 255, half: 58, lag: 1.2 },
  { at: 358, half: 46, lag: 2.4 },
] as const;

const away = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
/** 0 on the flat base, 1 on the bumps and the sides. */
const aloft = (angle: number) => 1 - smoothstep(0.35, 0.7, Math.sin(angle));
const WEIGHTS = BUMPS.map(({ at, half }) =>
  profile((angle) => {
    const d = away(angle, at * DEG) / (half * DEG);
    return d < 1 ? Math.cos((d * Math.PI) / 2) ** 2 * aloft(angle) : 0;
  }),
);
const PUFFED = profile((_, i) =>
  Math.min(
    1,
    WEIGHTS.reduce((sum, w) => sum + (w[i] ?? 0), 0),
  ),
);

/** A slow wave swells the bumps from left to right; flex puffs or flattens them all. */
function outline(base: readonly number[], { clock, flex }: OutlineState): number[] {
  const phase = (clock / BILLOW_PERIOD) * TAU;
  const swell = BUMPS.map(({ lag }) => BILLOW * Math.sin(phase - lag));
  const puff = PUFF * clamp(flex, -1, 1);
  const out = Array.from<number>({ length: PROFILE_SAMPLES });
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    let lift = (PUFFED[i] ?? 0) * puff;
    for (let k = 0; k < BUMPS.length; k++) lift += (WEIGHTS[k]?.[i] ?? 0) * (swell[k] ?? 0);
    out[i] = (base[i] ?? 0) * (1 + lift);
  }
  return out;
}

/** Soft rises that ease up and down with no contact, puffing as they rise. */
function bob(p: number, height: number, cycles: number): PoseDelta {
  const rise = ((1 - Math.cos(p * TAU * cycles)) / 2) * (1 - p);
  return { hop: height * rise, flex: 0.35 * rise };
}

const SPIN_SECONDS = 0.7;
const SPIN_BOB_SECONDS = 1.1;

export const cloud: BodyCharacter = {
  outline,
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
  // Vapour: the softest body. Everything eases in slowly and settles without ringing.
  springs: {
    x: { stiffness: 60, damping: 14 },
    hop: { stiffness: 70, damping: 14 },
    roll: { stiffness: 50, damping: 12 },
    squashX: { stiffness: 120, damping: 16 },
    squashY: { stiffness: 120, damping: 16 },
    scale: { stiffness: 80, damping: 15 },
    flex: { stiffness: 40, damping: 10 },
  },
  motions: {
    // It does not crouch or land: it puffs, rises, hangs, and drifts back down.
    jump: {
      duration: 1.6,
      delta: (p) => {
        const up = smoothstep(0.05, 0.45, p) - smoothstep(0.6, 1, p);
        return { hop: 12 * up, flex: 0.6 * up, gazeY: -0.3 * up };
      },
    },
    bounce: { duration: 2, delta: (p) => bob(p, 8, 2) },
    spinBounce: {
      duration: SPIN_SECONDS + SPIN_BOB_SECONDS,
      delta: (p) => {
        const t = p * (SPIN_SECONDS + SPIN_BOB_SECONDS);
        if (t >= SPIN_SECONDS)
          return { yaw: TAU, ...bob((t - SPIN_SECONDS) / SPIN_BOB_SECONDS, 5, 1) };
        const s = t / SPIN_SECONDS;
        return { yaw: TAU * smoothstep(0, 1, s), hop: 3 * Math.sin(s * Math.PI) };
      },
    },
    // Drifts aside and thins out, with no tilt.
    peek: {
      duration: 1.8,
      delta: (p) => {
        const e = smoothstep(0, 0.25, p) * (1 - smoothstep(0.75, 1, p));
        return { x: -12 * e, yaw: -0.5 * e, gazeX: -0.7 * e, hop: -2 * e, flex: -0.4 * e };
      },
    },
    // Three puffs while it sways a little.
    wiggle: {
      duration: 1.6,
      delta: (p) => {
        const puff = Math.sin(p * Math.PI * 3) ** 2 * (1 - p);
        const sway = Math.sin(p * TAU) * Math.sin(p * Math.PI);
        return { flex: 0.6 * puff, squashX: 0.04 * puff, x: 1.5 * sway };
      },
    },
    // A finger sinks in and the vapour fills back once. It does not wobble.
    poke: {
      duration: 0.9,
      delta: (p, { x, y }) => {
        const decay = (1 - p) ** 2;
        const dent = Math.cos(p * TAU) * decay;
        return {
          squashY: -0.12 * dent,
          squashX: 0.09 * dent,
          flex: -0.7 * dent,
          yaw: x * 0.45 * decay,
          pitch: y * 0.35 * decay,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
    // Sinks and spreads, then fills back with no pop.
    settle: {
      duration: 0.7,
      delta: (p) => {
        const dip = Math.sin(p * Math.PI);
        const blink = 1 - 0.95 * Math.exp(-(((p - 0.3) / 0.11) ** 2));
        return {
          squashY: -0.06 * dip,
          squashX: 0.05 * dip,
          flex: -0.3 * dip,
          hop: -1 * dip,
          openL: blink,
          openR: blink,
        };
      },
    },
    // Deflates: the bumps sink and the cloud spreads low.
    slump: {
      duration: 1.2,
      delta: (p) => {
        const sag = smoothstep(0, 0.35, p) * (1 - smoothstep(0.5, 1, p));
        return { squashY: -0.1 * sag, squashX: 0.08 * sag, flex: -0.9 * sag, hop: -2 * sag };
      },
    },
  },
  moods: {
    // Drifts side to side in place of rocking.
    thinking: (shared, t, _noise, ambient) => {
      if (!lively(ambient)) return { ...shared, flex: 0.15 };
      const drift = Math.sin(t * 1.1);
      return { ...shared, x: 2.5 * drift, roll: (shared.roll ?? 0) - 0.1 * drift, flex: 0.15 };
    },
    focused: (shared) => ({ ...shared, flex: -0.2 }),
    // Floats up and stays aloft, puffed, drifting slowly. It never lands.
    happy: (shared, t, _noise, ambient) =>
      lively(ambient)
        ? {
            ...shared,
            hop: 4 + 2 * Math.sin((t * TAU) / 2.2),
            x: 3 * Math.sin((t * TAU) / 4.4),
            roll: 0.4 * (shared.roll ?? 0),
            squashX: 1,
            squashY: 1,
            flex: 0.5,
          }
        : { ...shared, flex: 0.5 },
    love: (shared) => ({ ...shared, flex: 0.7 }),
    // Puffs up at the fright, then eases back to half puffed.
    surprised: (shared, t) => ({ ...shared, flex: 0.4 + 0.6 * Math.exp(-1.5 * t) }),
    // Gathers low: sinks, flattens and spreads.
    sorry: (shared, _t, _noise, ambient) => ({
      ...shared,
      hop: lively(ambient) ? -3.5 : shared.hop,
      squashX: 1.08,
      squashY: 0.92,
      flex: -0.8,
    }),
    dizzy: (shared, t) => ({ ...shared, flex: 0.5 * Math.sin(t * 2.1) }),
    asleep: (shared) => ({ ...shared, squashX: 1.04, squashY: 0.96, flex: -0.4 }),
  },
  ambient: {
    // Now and then it billows, beside the shared glances.
    waiting: {
      every: [6, 12],
      picks: [{ motion: "wink" }, { motion: "lookAround" }, { motion: "wiggle" }],
      space: [{ motion: "swoop" }, { motion: "flip" }],
    },
  },
};
