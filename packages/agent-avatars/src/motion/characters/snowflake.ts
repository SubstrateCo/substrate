import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { turned } from "./profile.ts";

const TAU = Math.PI * 2;
/** One sixth of a turn brings every arm onto the next one. */
const ARM_STEP = Math.PI / 3;
/** The arms drift one arm step in this many seconds at tempo 1. */
const DRIFT_SECONDS = 24;
/**
 * How far one unit of flex turns the arms around the face. The steepest side of an arm
 * changes 1.5 radii per radian, so this keeps a 0.02 flex step under 0.01 of a radius.
 */
const FLEX_TURN = 0.3;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/**
 * A falling leaf from `height` to the floor: it sinks slowly, swings side to side, rocks its
 * arms with the swing and rises a little at each end of a swing. It lands with no speed.
 */
function fall(q: number, height: number, sway: number, swings: number): PoseDelta {
  const swing = Math.sin(q * Math.PI * swings);
  const fade = 1 - q;
  return {
    hop: (height * (1 + Math.cos(Math.PI * q))) / 2 + 1.2 * swing * swing * fade,
    x: sway * swing * fade,
    flex: 0.9 * swing * fade,
  };
}

/** Soft lifts on a breath of air. Each one leaves and lands with no speed and no squash. */
const DRAFTS = [
  { height: 8, seconds: 0.62, turn: 0.5 },
  { height: 3.5, seconds: 0.5, turn: -0.35 },
  { height: 1.2, seconds: 0.38, turn: 0.2 },
];
const DRAFT_SECONDS = DRAFTS.reduce((sum, d) => sum + d.seconds, 0);

function draftAt(seconds: number): PoseDelta {
  let t = seconds;
  for (const { height, seconds: length, turn } of DRAFTS) {
    if (t < length) {
      const arc = Math.sin((t / length) * Math.PI);
      return { hop: height * arc * arc, flex: turn * arc };
    }
    t -= length;
  }
  return {};
}

const JUMP_RISE = 0.22;
const JUMP_HEIGHT = 14;
const SPIN_SHARE = 0.4;
const SPIN_HEIGHT = 6;

export const snowflake: BodyCharacter = {
  // A rigid crystal that turns its arms around a steady face. Flex turns them further.
  outline: (base, { clock, flex }) =>
    turned(base, (clock / DRIFT_SECONDS) * ARM_STEP + flex * FLEX_TURN),
  tempo: {
    waiting: 0.6,
    listening: 0.6,
    reading: 0.5,
    writing: 0.5,
    focused: 0.4,
    working: 1.4,
    searching: 1.4,
    happy: 3,
    love: 2,
    surprised: 2,
    sorry: 0.5,
    dizzy: 5,
    drowsy: 0.25,
    asleep: 0,
  },
  springs: {
    // Weightless: it floats down to a mood's height and does not land with a bounce.
    hop: { stiffness: 110, damping: 21 },
    // Light: a breath sways it.
    x: { stiffness: 70, damping: 12 },
    roll: { stiffness: 60, damping: 9 },
    // Crystal: it keeps its shape and does not wobble like jelly.
    squashX: { stiffness: 500, damping: 40 },
    squashY: { stiffness: 500, damping: 40 },
    // The arms ring briefly, like glass, when they turn.
    flex: { stiffness: 140, damping: 13 },
  },
  motions: {
    // No crouch: a breath lifts it, then it falls like a leaf.
    jump: {
      duration: 2.2,
      delta: (p) => {
        if (p < JUMP_RISE) {
          const rise = Math.sin(((p / JUMP_RISE) * Math.PI) / 2);
          return { hop: JUMP_HEIGHT * rise, gazeY: -0.3 * rise };
        }
        const q = (p - JUMP_RISE) / (1 - JUMP_RISE);
        return { ...fall(q, JUMP_HEIGHT, 6, 3), gazeY: -0.3 * (1 - smoothstep(0, 0.4, q)) };
      },
    },
    bounce: { duration: DRAFT_SECONDS, delta: (p) => draftAt(p * DRAFT_SECONDS) },
    // The cold shiver: a fast tremble of the body and the arms, with no squash.
    wiggle: {
      duration: 0.9,
      delta: (p) => {
        const cold = Math.sin(p * Math.PI);
        const shake = Math.sin(p * TAU * 10) * cold;
        const squint = 1 - 0.25 * cold;
        return { x: 1.4 * shake, flex: 0.25 * shake, openL: squint, openR: squint };
      },
    },
    // Glass: the arms flick round and ring back while the face only turns.
    poke: {
      duration: 0.8,
      delta: (p, { x, y }) => {
        const decay = (1 - p) ** 2;
        const side = x < 0 ? -1 : 1;
        return {
          flex: side * 0.9 * Math.sin(p * TAU * 2.5) * decay,
          hop: 3 * Math.sin(p * Math.PI) * (1 - p),
          yaw: x * 0.45 * decay,
          pitch: y * 0.35 * decay,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
    // It alights: a small lift, a rock of the arms, and no thud.
    settle: {
      duration: 0.6,
      delta: (p) => {
        const blink = 1 - 0.95 * bump(p, 0.3, 0.11);
        return {
          hop: 1.5 * Math.sin(Math.PI * p) ** 2,
          flex: 0.3 * Math.sin(p * TAU * 1.5) * (1 - p),
          openL: blink,
          openR: blink,
        };
      },
    },
    spinBounce: {
      duration: 2,
      delta: (p) => {
        if (p < SPIN_SHARE) {
          const q = p / SPIN_SHARE;
          return { yaw: easeInOutCubic(q) * TAU, hop: SPIN_HEIGHT * Math.sin((q * Math.PI) / 2) };
        }
        return fall((p - SPIN_SHARE) / (1 - SPIN_SHARE), SPIN_HEIGHT, 3, 2);
      },
    },
  },
  moods: {
    // A crystal does not squash: it floats on a draft while the arms twirl.
    happy: (shared, t, _noise, ambient) => {
      const hop = ambient === "lively" ? 3 + 2.5 * Math.sin((t * TAU) / 1.9) : shared.hop;
      return { ...shared, hop, squashX: 1, squashY: 1 };
    },
    // The arms flinch round as it lifts, and stay rigid.
    surprised: (shared, t) => {
      const jolt = t < 0.45 ? Math.sin((t / 0.45) * Math.PI) : 0;
      return { ...shared, squashX: 1, squashY: 1, flex: 0.6 * jolt };
    },
    sorry: (shared) => ({ ...shared, squashX: 1, squashY: 1 }),
  },
  ambient: {
    waiting: {
      every: [6, 12],
      picks: [{ motion: "lookAround" }, { motion: "wiggle" }, { motion: "wink" }],
    },
  },
};
