import {
  MOTIONS as SHARED,
  pokeRecoil,
  wakeEyes,
  type Motion,
  type MotionSpec,
} from "../gestures/gestures.ts";
import { bump, clamp01, smoothstep, TAU } from "../math.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { lazy, profile } from "./profile.ts";

const QUARTER = Math.PI / 2;

/** Folded leaves (flex -1) draw their tips in by this much, in body radii, toward the face. */
const FOLD = 0.17;
/** Folding also lowers the notches a little; they stay above the face core. */
const FOLD_NOTCH = 0.02;
/** The lower leaves rest on the floor, so they fold, open and flutter less. */
const GROUNDED = 0.7;
/** Open leaves (flex 1) fill out at their shoulders; the tips are already at the limit. */
const OPEN = 0.06;
/** The flutter: each leaf grows and leans by this much at its tip and flanks. */
const GROW = 0.014;
const LEAN = 0.025;
/** Clock speeds of the four leaves, in radians per second, so no two move in step. */
const LEAF_SPEEDS = [1.9, 2.5, 2.1, 2.8];
/** From the centre to where the lower leaves touch the floor, in view units. */
const STEM = 33;

// Per sample: its leaf, the shapes the leaves move in, and how free it is of the floor. Every
// shape but the fold is 0 at the notches, so the breeze and the opening never move a notch.
const leafIndex = (angle: number) => Math.round((angle - Math.PI / 4) / QUARTER);
const leafOffset = (angle: number) => angle - Math.PI / 4 - leafIndex(angle) * QUARTER;
const leafWeights = lazy(() => {
  const leaf = profile((angle) => ((leafIndex(angle) % 4) + 4) % 4);
  const free = profile((angle) => 1 - GROUNDED * Math.max(0, Math.sin(angle)) ** 2);
  const tip = profile((angle, i) => Math.cos(2 * leafOffset(angle)) ** 2 * (free[i] ?? 0));
  const flank = profile((angle, i) => Math.sin(4 * leafOffset(angle)) * (free[i] ?? 0));
  const shoulder = profile((angle, i) => Math.sin(4 * leafOffset(angle)) ** 4 * (free[i] ?? 0));
  const grow = Array.from<number>({ length: LEAF_SPEEDS.length });
  const lean = Array.from<number>({ length: LEAF_SPEEDS.length });
  const out = Array.from<number>({ length: leaf.length });
  return { leaf, free, tip, flank, shoulder, grow, lean, out };
});

/** A lean of the whole plant that turns about its base, so the leaves sway on their stem. */
function sway(angle: number): PoseDelta {
  return { roll: angle, x: STEM * Math.sin(angle), hop: -STEM * (1 - Math.cos(angle)) };
}

const MOTIONS: Partial<Record<Motion, MotionSpec>> = {
  // A pinwheel: lifted clear of the floor, it whirls one turn in the wind and coasts to a stop.
  // Any quarter turn shows the same leaves, so only the face shows how far it went.
  spin: {
    duration: 1.4,
    delta: (p) => {
      const lift = smoothstep(0, 0.16, p) * (1 - smoothstep(0.84, 1, p));
      const turn = 1 - (1 - clamp01((p - 0.1) / 0.75)) ** 3;
      return { roll: turn * TAU, hop: 8 * lift, flex: 0.6 * lift };
    },
  },
  // The leaves close on the crouch, fling open in the air and ruffle as it lands.
  jump: {
    duration: SHARED.jump.duration,
    delta: (p, params) => ({
      ...SHARED.jump.delta(p, params),
      flex: -0.6 * bump(p, 0.1, 0.06) + 0.8 * bump(p, 0.44, 0.13) - 0.3 * bump(p, 0.77, 0.05),
    }),
  },
  // The leaves droop past the sorry pose, then lift a little to hold it.
  slump: {
    duration: SHARED.slump.duration,
    delta: (p, params) => ({
      ...SHARED.slump.delta(p, params),
      flex: -0.5 * Math.sin(p * Math.PI) * (1 - p),
    }),
  },
  // A gust: the plant leans with the wind, springs back past upright and settles.
  wiggle: {
    duration: 1.6,
    delta: (p) => ({
      ...sway(0.15 * Math.sin(TAU * 2.2 * p) * (1 - p) ** 1.5),
      flex: 0.35 * Math.sin(TAU * 4 * p) * (1 - p),
    }),
  },
  // Touched, the leaves flinch shut and the stem bows under the touched side, then both recover.
  poke: {
    duration: 0.9,
    delta: (p, params) => ({
      ...sway(0.22 * params.x * Math.sin(TAU * 1.75 * p) * (1 - p) ** 2),
      flex: -0.8 * smoothstep(0, 0.08, p) * (1 - smoothstep(0.25, 0.85, p)),
      ...pokeRecoil(p, params, { yaw: 0.3, pitch: 0.3 }),
    }),
  },
  // Morning: the folded leaves open past wide, then rest.
  wake: {
    duration: 1,
    delta: (p) => {
      const stretch = bump(p, 0.55, 0.15);
      return {
        flex: -0.9 * (1 - smoothstep(0, 0.6, p)) + 0.45 * stretch,
        hop: 3 * stretch,
        squashY: 0.05 * stretch,
        ...wakeEyes(p),
      };
    },
  },
};

export const clover: BodyCharacter = {
  outline(base, { clock, flex }) {
    if (clock === 0 && flex === 0) return base;
    const { leaf: leaves, free, tip, flank, shoulder, grow, lean, out: scratch } = leafWeights();
    const open = OPEN * Math.max(0, flex);
    const fold = Math.max(0, -flex);
    // All leaves start at rest, so a still avatar on a stopped clock shows the rest outline.
    for (let k = 0; k < LEAF_SPEEDS.length; k++) {
      const speed = LEAF_SPEEDS[k]!;
      grow[k] = clock === 0 ? 0 : GROW * Math.sin(speed * clock);
      lean[k] = clock === 0 ? 0 : LEAN * Math.sin(0.8 * speed * clock);
    }
    const out =
      base.length === scratch.length ? scratch : Array.from<number>({ length: base.length });
    for (let i = 0; i < base.length; i++) {
      const leaf = leaves[i] ?? 0;
      out[i] =
        (base[i] ?? 0) +
        open * (shoulder[i] ?? 0) -
        fold * (FOLD * (tip[i] ?? 0) + FOLD_NOTCH * (free[i] ?? 0)) +
        (grow[leaf] ?? 0) * (tip[i] ?? 0) +
        (lean[leaf] ?? 0) * (flank[i] ?? 0);
    }
    return out;
  },
  // The breeze in the leaves: calm while it works, brisk when it is glad, still asleep.
  tempo: {
    listening: 0.7,
    reading: 0.5,
    writing: 0.6,
    focused: 0.4,
    happy: 1.8,
    love: 1.3,
    surprised: 2,
    dizzy: 2.5,
    sorry: 0.4,
    drowsy: 0.3,
    asleep: 0,
  },
  motions: MOTIONS,
  moods: {
    listening: (shared) => ({ ...shared, flex: 0.2 }),
    focused: (shared) => ({ ...shared, flex: -0.2 }),
    happy: (shared, _t, _noise, ambient) => ({
      ...shared,
      ...(ambient === "lively" && { x: STEM * Math.sin(shared.roll ?? 0) }),
      flex: 0.7,
    }),
    love: (shared, _t, _noise, ambient) => ({
      ...shared,
      ...(ambient === "lively" && { x: STEM * Math.sin(shared.roll ?? 0) }),
      flex: 0.5,
    }),
    surprised: (shared, t) => ({ ...shared, flex: 0.4 + 0.6 * Math.exp(-3 * t) }),
    sorry: (shared) => ({ ...shared, flex: -0.65 }),
    // The leaves close as the head droops and open a little as it catches itself.
    drowsy: (shared) => ({
      ...shared,
      flex: -0.2 - 0.6 * clamp01(((shared.pitch ?? 0) - 0.05) / 0.22),
    }),
    asleep: (shared) => ({ ...shared, flex: -0.9 }),
  },
  // A glad clover spins like a pinwheel now and then.
  ambient: {
    happy: { every: [4, 8], picks: [{ motion: "spin" }, { motion: "wink" }] },
  },
  // A light stem that springs back with a little overshoot, and leaves that do not squish.
  springs: {
    roll: { stiffness: 100, damping: 10 },
    x: { stiffness: 100, damping: 10 },
    flex: { stiffness: 150, damping: 12 },
    squashX: { stiffness: 420, damping: 28 },
    squashY: { stiffness: 420, damping: 28 },
  },
};
