import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { bump, clamp01, easeInOutCubic } from "../math.ts";
import { HAPPY_PERIOD } from "../moods.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import {
  ambient,
  defineCharacter,
  livelyPivot,
  peekMotion,
  pivotOnCorner,
  scaleSquash,
  stepAt,
  stiffMotion,
  totalSeconds,
} from "./kit.ts";
import { lazy } from "./profile.ts";

const SIXTH = Math.PI / 3;

const arch = (p: number, from: number, to: number) =>
  Math.sin(Math.PI * clamp01((p - from) / (to - from)));

// The rest outline is a hexagon with round corners. Its vertex radius is 1 and its flat sits
// at `bottom`, so the corner circles sit at `center` and have radius `radius`.
const corner = lazy(() => {
  const center = (1 - bodyGeometry("hexagon").bottom) / (1 - Math.cos(Math.PI / 6));
  return { x: center / 2, y: center * Math.sin(SIXTH), radius: 1 - center };
});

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
const tip = (roll: number) => pivotOnCorner(roll, corner(), BODY_RADIUS);

/** The hard knock of a flat landing on the floor. */
const clack = (strength: number): PoseDelta => ({
  squashY: -0.035 * strength,
  squashX: 0.025 * strength,
});

/** A wrench turn: the face clicks round in six sixths and holds still on each flat. */
function ratchet(p: number): PoseDelta {
  const wind = -0.15 * arch(p, 0, 0.16);
  const u = clamp01((p - 0.1) / 0.9) * 6;
  const step = Math.min(5, Math.floor(u));
  const within = u - step;
  const knock = bump(within, CLICK_LANDS + 0.04, 0.07);
  return {
    yaw: (step + easeInOutCubic(clamp01(within / CLICK_LANDS))) * SIXTH + wind,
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
const BOUNCE_SECONDS = totalSeconds(BOUNCES);

/** Hard bounces: short, low and nearly without squash, with a small turn in the first flight. */
function bounce(seconds: number): PoseDelta {
  const active = stepAt(BOUNCES, seconds);
  if (!active) return {};
  const {
    step: { height },
    index,
    phase,
  } = active;
  const knock = (bump(phase, 0, 0.08) + bump(phase, 1, 0.08)) * (height / 14);
  return {
    hop: 4 * height * phase * (1 - phase),
    roll: index === 0 ? 0.18 * Math.sin(Math.PI * phase) : 0,
    ...clack(knock),
  };
}

export const hexagon: BodyCharacter = defineCharacter({
  springs: {
    squash: [600, 40],
    roll: [300, 30],
  },
  motions: {
    spin: { duration: 1.3, delta: ratchet },
    wiggle: { duration: 1.2, delta: rock },
    bounce: { duration: BOUNCE_SECONDS, delta: (p) => bounce(p * BOUNCE_SECONDS) },
    jump: stiffMotion("jump", STIFF),
    peek: peekMotion((e) => tip(-0.4 * e)),
    poke: {
      duration: 0.8,
      delta: (p, params) => {
        const lean = 0.3 * arch(p, 0, 0.55) - 0.06 * arch(p, 0.55, 0.8);
        return {
          ...tip(params.x * lean),
          ...clack(bump(p, 0.55, 0.05) + 0.4 * bump(p, 0.8, 0.05)),
          ...pokeRecoil(p, params, { yaw: 0.4, pitch: 0.3 }),
        };
      },
    },
    settle: {
      duration: 0.5,
      delta: (p) => ({
        hop: 1.5 * arch(p, 0, 0.45),
        ...clack(bump(p, 0.5, 0.07)),
        ...settleBlink(p),
      }),
    },
  },
  moods: {
    thinking: (shared) => ({
      ...shared,
      roll: Math.round((shared.roll ?? 0) / RATCHET) * RATCHET,
    }),
    happy: (shared, t, _noise, level) => {
      const pose = scaleSquash(shared, STIFF);
      if (level !== "lively") return pose;
      // Each hop turns a little in the air, to alternate sides, and lands flat.
      const phase = (t % HAPPY_PERIOD) / HAPPY_PERIOD;
      const side = Math.floor(t / HAPPY_PERIOD) % 2 === 0 ? 1 : -1;
      return { ...pose, roll: (pose.roll ?? 0) + 0.12 * side * arch(phase, 0, 0.55) };
    },
    surprised: (shared) => scaleSquash(shared, STIFF),
    sorry: (shared) => scaleSquash(shared, STIFF),
    confused: livelyPivot(tip),
    dizzy: livelyPivot(tip),
  },
  ambient: {
    // The corner rock travels too far for a quiet list, so only the ratchet spin is added.
    happy: ambient([4, 8], ["spin", "wink"]),
  },
});
