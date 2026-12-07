import type { Mood } from "../../config/presets.ts";
import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import type { Ambient } from "../gestures/choreography.ts";
import type { Motion, MotionSpec } from "../gestures/gestures.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";

const TAU = Math.PI * 2;

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Flex 1 drops the top by twice this and widens the low sides by about this. */
const POOL = 0.04;
/** A quiver that runs round the edge while the jelly is out of shape. */
const RIPPLE = 0.015;
const RIPPLE_SPEED = 5;
const RIPPLE_LOBES = 3;

// Flex above 0 pools: the top sinks and the low sides spread. Below 0 it stretches up.
// The shape is 0 at the bottom, so the blob keeps its place on the floor.
const POOL_WEIGHT = Array.from({ length: PROFILE_SAMPLES }, (_, i) => {
  const a = profileAngle(i);
  return Math.cos(2 * a) + Math.sin(a);
});
const RIPPLE_SIN = Array.from({ length: PROFILE_SAMPLES }, (_, i) =>
  Math.sin(RIPPLE_LOBES * profileAngle(i)),
);
const RIPPLE_COS = Array.from({ length: PROFILE_SAMPLES }, (_, i) =>
  Math.cos(RIPPLE_LOBES * profileAngle(i)),
);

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
const BOUNCE_AIR = BOUNCES.reduce((sum, b) => sum + b.seconds, 0);
const BOUNCE_TAIL = 0.6;

function bounce(p: number): PoseDelta {
  const t = p * (BOUNCE_AIR + BOUNCE_TAIL);
  let start = 0;
  let hop = 0;
  let flex = 0;
  for (const { height, seconds } of BOUNCES) {
    const share = height / 12;
    const phase = (t - start) / seconds;
    if (phase >= 0 && phase < 1) {
      const air = 4 * phase * (1 - phase);
      hop = height * air;
      flex -= 0.3 * share * air;
    }
    flex += 0.9 * share * jiggle(t - start - seconds);
    start += seconds;
  }
  return { ...sag(flex * (1 - smoothstep(0.85, 1, p))), hop };
}

const JUMP_SAG = 0.3;
const JUMP_AIR = 0.55;
const JUMP_SECONDS = 1.6;

function jump(p: number): PoseDelta {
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
}

const MOTIONS: Partial<Record<Motion, MotionSpec>> = {
  jump: { duration: JUMP_SECONDS, delta: jump },
  bounce: { duration: BOUNCE_AIR + BOUNCE_TAIL, delta: bounce },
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
    delta: (p, { x, y }) => {
      const decay = (1 - p) ** 2;
      return {
        ...sag(1.2 * jiggle(p * 0.9 + 0.04) * (1 - smoothstep(0.8, 1, p))),
        yaw: x * 0.45 * decay,
        pitch: y * 0.35 * decay,
        eyeKind: p < 0.35 ? "squeeze" : undefined,
      };
    },
  },
  settle: {
    duration: 0.7,
    delta: (p) => {
      const blink = 1 - 0.95 * Math.exp(-(((p - 0.25) / 0.09) ** 2));
      const plop = 0.5 * jiggle(p * 0.7) * (1 - smoothstep(0.75, 1, p));
      return { ...sag(plop), openL: blink, openR: blink };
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
};

const WOBBLE_KICK = { kick: { channel: "flex", velocity: 2.5 } } as const;

const AMBIENT: Partial<Record<Mood, Ambient>> = {
  waiting: {
    every: [6, 12],
    picks: [{ motion: "wink" }, { motion: "lookAround" }, WOBBLE_KICK],
    space: [{ motion: "swoop" }, { motion: "flip" }],
  },
  confused: {
    every: [2.6, 4.2],
    picks: [
      { kick: { channel: "roll", velocity: 1.4 } },
      { kick: { channel: "roll", velocity: -1.4 } },
      { kick: { channel: "flex", velocity: 3.5 } },
    ],
  },
};

export const blob: BodyCharacter = {
  outline(base, { clock, flex }) {
    const f = clamp(flex, -1, 1);
    const pool = POOL * f;
    const ripple = RIPPLE * Math.abs(f);
    const c = Math.cos(RIPPLE_SPEED * clock);
    const s = Math.sin(RIPPLE_SPEED * clock);
    const out = Array.from<number>({ length: base.length });
    for (let i = 0; i < base.length; i++) {
      const wave = (RIPPLE_SIN[i] ?? 0) * c - (RIPPLE_COS[i] ?? 0) * s;
      out[i] = (base[i] ?? 0) * (1 + pool * (POOL_WEIGHT[i] ?? 0) + ripple * wave);
    }
    return out;
  },
  tempo: { happy: 1.3, dizzy: 1.5, drowsy: 0.5, asleep: 0 },
  springs: {
    squashX: { stiffness: 160, damping: 9 },
    squashY: { stiffness: 160, damping: 9 },
    flex: { stiffness: 90, damping: 6 },
    roll: { stiffness: 70, damping: 8 },
    x: { stiffness: 70, damping: 12 },
    hop: { stiffness: 300, damping: 22 },
    scale: { stiffness: 120, damping: 9 },
  },
  motions: MOTIONS,
  moods: {
    happy(shared) {
      // Read the shared hop back out, so the jelly stretches in the air and pools on landing.
      const hop = shared.hop ?? 0;
      const land = (1 + hop * 0.006 - (shared.squashY ?? 1)) / 0.08;
      return { ...shared, flex: 0.7 * land - 0.05 * hop };
    },
    surprised(shared) {
      return { ...shared, flex: -0.07 * (shared.hop ?? 0) };
    },
    sorry: (shared) => ({ ...shared, flex: 0.45 }),
    drowsy(shared) {
      const droop = ((shared.pitch ?? 0.05) - 0.05) / 0.22;
      return { ...shared, flex: 0.1 + 0.35 * droop };
    },
    asleep: (shared) => ({ ...shared, flex: 0.55 }),
    dizzy: (shared, t) => ({ ...shared, flex: 0.4 * Math.sin(t * 3.2 - 1.2) }),
  },
  ambient: AMBIENT,
};
