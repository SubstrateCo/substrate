import { bodyGeometry } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOTIONS } from "../gestures/gestures.ts";
import type { MoodPose, PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";

const SIXTH = Math.PI / 3;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const ease = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));
const arch = (p: number, from: number, to: number) =>
  Math.sin(Math.PI * clamp01((p - from) / (to - from)));

// The rest outline is a hexagon with round corners. Its vertex radius is 1 and its flat sits
// at `bottom`, so the corner circles sit at `CORNER_CENTER` and have radius `CORNER`.
const BOTTOM = bodyGeometry("hexagon").bottom;
const CORNER_CENTER = (1 - BOTTOM) / (1 - Math.cos(Math.PI / 6));
const CORNER = 1 - CORNER_CENTER;

/** A rigid body squashes a third as much as the shared jelly. */
const STIFF = 1 / 3;
/** Each tick of a ratchet roll in a mood, in radians. */
const RATCHET = 0.05;
/** Where the turn of each spin click lands, as a share of the click. */
const CLICK_LANDS = 0.55;

/**
 * A hexagon cannot lean on its flat: it tips onto a bottom corner and rolls on it. `roll` turns
 * the drawing about its centre, so this moves the centre to keep that corner on the floor.
 */
function tip(roll: number) {
  const side = roll >= 0 ? 1 : -1;
  const cx = (side * CORNER_CENTER) / 2;
  const cy = CORNER_CENTER * Math.sin(SIXTH);
  const sin = Math.sin(roll);
  const lift = 1 - Math.cos(roll);
  return {
    roll,
    x: BODY_RADIUS * (cx * lift + cy * sin + CORNER * roll),
    hop: BODY_RADIUS * (cx * sin - cy * lift),
  };
}

/** The hard knock of a flat landing on the floor. */
const clack = (strength: number): PoseDelta => ({
  squashY: -0.035 * strength,
  squashX: 0.025 * strength,
});

const stiff = (pose: Partial<MoodPose>): Partial<MoodPose> => ({
  ...pose,
  squashX: 1 + ((pose.squashX ?? 1) - 1) * STIFF,
  squashY: 1 + ((pose.squashY ?? 1) - 1) * STIFF,
});

const tipped = (pose: Partial<MoodPose>): Partial<MoodPose> => {
  const { x, hop } = tip(pose.roll ?? 0);
  return { ...pose, x: (pose.x ?? 0) + x, hop: (pose.hop ?? 0) + hop };
};

/** A wrench turn: the face clicks round in six sixths and holds still on each flat. */
function ratchet(p: number): PoseDelta {
  const wind = -0.15 * arch(p, 0, 0.16);
  const u = clamp01((p - 0.1) / 0.9) * 6;
  const step = Math.min(5, Math.floor(u));
  const within = u - step;
  const knock = bump(within, CLICK_LANDS + 0.04, 0.07);
  return {
    yaw: (step + ease(clamp01(within / CLICK_LANDS))) * SIXTH + wind,
    roll: 0.03 * knock,
    ...clack(0.8 * knock),
  };
}

/** Rocks from corner to corner and lands flat with a knock between each rock. */
const ROCKS = [0.26, -0.26, 0.16, -0.08];

function rock(p: number): PoseDelta {
  const u = p * ROCKS.length;
  const index = Math.min(ROCKS.length - 1, Math.floor(u));
  const within = u - index;
  const landing = index > 0 ? bump(within, 0, 0.07) : 0;
  return { ...tip((ROCKS[index] ?? 0) * Math.sin(Math.PI * within)), ...clack(landing) };
}

const BOUNCES = [
  { height: 14, seconds: 0.46 },
  { height: 5, seconds: 0.28 },
  { height: 1.5, seconds: 0.16 },
];
const BOUNCE_SECONDS = BOUNCES.reduce((sum, b) => sum + b.seconds, 0);

/** Hard bounces: short, low and nearly without squash, with a small turn in the first flight. */
function bounce(seconds: number): PoseDelta {
  let t = seconds;
  for (const [index, { height, seconds: length }] of BOUNCES.entries()) {
    if (t < length) {
      const phase = t / length;
      const knock = (bump(phase, 0, 0.08) + bump(phase, 1, 0.08)) * (height / 14);
      return {
        hop: 4 * height * phase * (1 - phase),
        roll: index === 0 ? 0.18 * Math.sin(Math.PI * phase) : 0,
        ...clack(knock),
      };
    }
    t -= length;
  }
  return {};
}

export const hexagon: BodyCharacter = {
  springs: {
    squashX: { stiffness: 600, damping: 40 },
    squashY: { stiffness: 600, damping: 40 },
    roll: { stiffness: 300, damping: 30 },
  },
  motions: {
    spin: { duration: 1.3, delta: ratchet },
    wiggle: { duration: 1.2, delta: rock },
    bounce: { duration: BOUNCE_SECONDS, delta: (p) => bounce(p * BOUNCE_SECONDS) },
    jump: {
      duration: MOTIONS.jump.duration,
      delta: (p, params) => {
        const shared = MOTIONS.jump.delta(p, params);
        return {
          ...shared,
          squashX: (shared.squashX ?? 0) * STIFF,
          squashY: (shared.squashY ?? 0) * STIFF,
        };
      },
    },
    peek: {
      duration: 1.8,
      delta: (p) => {
        const e = smoothstep(0, 0.25, p) * (1 - smoothstep(0.75, 1, p));
        return { ...tip(-0.4 * e), yaw: -0.5 * e, gazeX: -0.7 * e };
      },
    },
    poke: {
      duration: 0.8,
      delta: (p, { x, y }) => {
        const decay = (1 - p) ** 2;
        const lean = 0.3 * arch(p, 0, 0.55) - 0.06 * arch(p, 0.55, 0.8);
        return {
          ...tip(x * lean),
          ...clack(bump(p, 0.55, 0.05) + 0.4 * bump(p, 0.8, 0.05)),
          yaw: x * 0.4 * decay,
          pitch: y * 0.3 * decay,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
    settle: {
      duration: 0.5,
      delta: (p) => {
        const blink = 1 - 0.95 * bump(p, 0.3, 0.11);
        return {
          hop: 1.5 * arch(p, 0, 0.45),
          ...clack(bump(p, 0.5, 0.07)),
          openL: blink,
          openR: blink,
        };
      },
    },
  },
  moods: {
    thinking: (shared) => ({
      ...shared,
      roll: Math.round((shared.roll ?? 0) / RATCHET) * RATCHET,
    }),
    happy: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return stiff(shared);
      // Each hop turns a little in the air, to alternate sides, and lands flat.
      const phase = (t % 0.95) / 0.95;
      const side = Math.floor(t / 0.95) % 2 === 0 ? 1 : -1;
      return stiff({ ...shared, roll: (shared.roll ?? 0) + 0.12 * side * arch(phase, 0, 0.55) });
    },
    surprised: (shared) => stiff(shared),
    sorry: (shared) => stiff(shared),
    confused: (shared, _t, _noise, ambient) => (ambient === "lively" ? tipped(shared) : shared),
    dizzy: (shared, _t, _noise, ambient) => (ambient === "lively" ? tipped(shared) : shared),
  },
  ambient: {
    happy: {
      every: [4, 8],
      // The corner rock travels too far for a quiet list, so only the ratchet spin is added.
      picks: [{ motion: "spin" }, { motion: "wink" }],
    },
  },
};
