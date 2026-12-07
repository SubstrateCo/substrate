import { bodyGeometry } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import type { MotionSpec } from "../gestures/gestures.ts";
import type { MoodPose } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { profile } from "./profile.ts";

const TAU = Math.PI * 2;

/** From the centre down to the point the diamond stands on, in view units. */
const PIVOT = BODY_RADIUS * bodyGeometry("diamond").bottom;
/** How far flex 1 pushes each point out, in body radii. */
const SHARPEN = 0.08;
/** At flex -1 the outline goes this far toward a round shape of radius `ROUND`. */
const DULL = 0.55;
const ROUND = 0.86;
/** Weight of each sample by its nearness to one of the four points. */
const POINTS = profile((angle) => Math.max(0, Math.cos(4 * angle)) ** 6);
/** An eighth of a turn: the square on its corner comes to rest on a flat side. */
const FLAT = Math.PI / 4;
/** How far fast spinning sharpens the points. */
const SPIN_SHARP = 0.5;
/** Drowsy leans this many times the shared droop. */
const DROWSY_LEAN = 2.5;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;

/**
 * A roll about the bottom point instead of the centre: the centre swings sideways and dips,
 * so the point stays where it stands.
 */
const onPoint = (roll: number) => ({
  roll,
  x: PIVOT * Math.sin(roll),
  hop: -PIVOT * (1 - Math.cos(roll)),
});

/** A rock that dies away: `rocks` half swings, the first one `lean` radians. */
const teeter = (p: number, lean: number, rocks: number) =>
  lean * Math.sin(Math.PI * rocks * p) * (1 - p) ** 2;

/** The mood pose, balanced on the point at `roll`. */
function balance(pose: Partial<MoodPose>, roll: number): Partial<MoodPose> {
  const point = onPoint(roll);
  return { ...pose, roll, x: (pose.x ?? 0) + point.x, hop: (pose.hop ?? 0) + point.hop };
}

/** A top: spun fast, it slows, and as it slows it wobbles on its point until it steadies. */
const spin: MotionSpec = {
  duration: 1.6,
  delta: (p) => {
    const windUp = 0.12;
    if (p < windUp) {
      const w = Math.sin(((p / windUp) * Math.PI) / 2);
      return { yaw: -0.3 * w, flex: SPIN_SHARP * w };
    }
    const u = (p - windUp) / (1 - windUp);
    const wobble = 4 * smoothstep(0.3, 1, u) * (1 - u);
    const phase = u * TAU * 3.5;
    return {
      yaw: -0.3 + (2 * TAU + 0.3) * easeOutCubic(u),
      flex: SPIN_SHARP * (1 - u) ** 2,
      pitch: 0.12 * Math.cos(phase) * wobble,
      ...onPoint(0.14 * Math.sin(phase) * wobble),
    };
  },
};

const spinBounce: MotionSpec = {
  duration: 1.6,
  delta: (p) => {
    const t = p * 1.6;
    if (t < 0.7) {
      const u = t / 0.7;
      return { yaw: TAU * easeOutCubic(u), flex: SPIN_SHARP * Math.sin(Math.PI * u) };
    }
    const s = t - 0.7;
    if (s < 0.4) {
      const up = Math.sin((Math.PI * s) / 0.4);
      return { yaw: TAU, hop: 7 * up, flex: 0.6 * up };
    }
    return { yaw: TAU, ...onPoint(teeter((s - 0.4) / 0.5, 0.12, 3)) };
  },
};

/** Spun up hard, the top runs down and its wobble grows wide before it dies. */
const spinDizzy: MotionSpec = {
  duration: 2.2,
  delta: (p) => {
    const t = p * 2.2;
    // Two turns speeding up, then one slowing down at the same speed where they meet.
    const yaw =
      t < 0.8 ? 2 * TAU * (t / 0.8) ** 2 : 2 * TAU + TAU * easeOutCubic(clamp01((t - 0.8) / 0.6));
    if (t < 0.8) return { yaw };
    const s = t - 0.8;
    const q = clamp01(s / 1.4);
    const wobble = smoothstep(0, 0.25, q) * (1 - q) ** 1.5;
    const phase = 7 * s + 5 * s * s;
    return {
      yaw,
      pitch: 0.15 * Math.cos(phase) * wobble,
      ...onPoint(0.28 * Math.sin(phase) * wobble),
      openL: 1 - wobble * (0.45 + 0.15 * Math.sin(21 * s)),
      openR: 1 - wobble * (0.45 + 0.15 * Math.sin(21 * s + 1)),
    };
  },
};

export const diamond: BodyCharacter = {
  // The points sharpen when alert and dull when low.
  outline(base, { flex }) {
    const out = Array.from<number>({ length: base.length });
    for (let i = 0; i < base.length; i++) {
      const r = base[i] ?? 0;
      out[i] = flex >= 0 ? r + flex * SHARPEN * (POINTS[i] ?? 0) : r - flex * DULL * (ROUND - r);
    }
    return out;
  },
  // Hard and exact: no squash give, a quick roll that corrects itself with a small overshoot.
  springs: {
    roll: { stiffness: 200, damping: 17 },
    // The same as roll, so a mood's lean and its pivot move together and the point stays put.
    x: { stiffness: 200, damping: 17 },
    yaw: { stiffness: 140, damping: 12 },
    squashX: { stiffness: 500, damping: 40 },
    squashY: { stiffness: 500, damping: 40 },
    flex: { stiffness: 300, damping: 22 },
  },
  motions: {
    spin,
    spinBounce,
    spinDizzy,
    wiggle: { duration: 1, delta: (p) => onPoint(teeter(p, 0.18, 5)) },
    // Sorry: it nearly tips over, catches itself, and rocks back upright.
    slump: { duration: 1.2, delta: (p) => onPoint(teeter(p, 0.6, 2.5)) },
    // Off its side and back onto the point, landing with a small teeter.
    wake: {
      duration: 0.8,
      delta: (p) => {
        const eyes = { eyeScale: 0.3 * (1 - p), eyeOpen: 0.2 * (1 - p) };
        if (p < 0.45) {
          const up = Math.sin((Math.PI * p) / 0.45);
          return { ...eyes, hop: 8 * up, flex: 0.6 * up };
        }
        return { ...eyes, ...onPoint(teeter((p - 0.45) / 0.55, 0.1, 3)) };
      },
    },
    // A knock sets it rocking on its point; the points flare instead of a jelly squash.
    poke: {
      duration: 0.7,
      delta: (p, { x, y }) => {
        const decay = (1 - p) ** 2;
        return {
          ...onPoint(teeter(p, 0.22 * x, 3)),
          yaw: x * 0.45 * decay,
          pitch: y * 0.35 * decay,
          flex: 0.7 * (1 - p) ** 3,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
  },
  moods: {
    // Small leans that it keeps correcting; the roll spring adds the little overshoot.
    waiting: (shared, t, noise, ambient) =>
      ambient === "lively" ? balance(shared, noise.step(41, t, 2.4) * 0.035) : shared,
    // Lands leaning to one side, rights itself, and leans the other way on the next hop.
    happy: (shared, t, _noise, ambient) => {
      const pose = { ...shared, squashX: 1, squashY: 1, flex: ((shared.hop ?? 0) / 6) * 0.5 };
      return ambient === "lively" ? balance(pose, 0.1 * Math.sin((Math.PI * t) / 0.95)) : pose;
    },
    surprised: (shared, t) => ({
      ...shared,
      squashX: 1,
      squashY: 1,
      flex: 0.3 + 0.6 * Math.exp(-2 * t),
    }),
    focused: (shared) => ({ ...shared, flex: 0.35 }),
    sorry: (shared, _t, _noise, ambient) => {
      const pose = { ...shared, flex: -0.6 };
      return ambient === "lively" ? balance(pose, 0.1) : pose;
    },
    // A wobbling top: the shared circling of roll, yaw and pitch, pivoted on the point. The
    // pivot already swings the top further, so the lean is smaller than the shared one.
    dizzy: (shared, _t, _noise, ambient) =>
      ambient === "lively" ? balance({ ...shared, x: 0 }, (shared.roll ?? 0) * 0.75) : shared,
    // It leans further as it nods off: the shared droop, larger and on the point.
    drowsy: (shared, _t, _noise, ambient) =>
      ambient === "lively" ? balance(shared, (shared.roll ?? 0) * DROWSY_LEAN) : shared,
    // Too sleepy to balance: it lies down on a flat side as a plain square.
    asleep: (shared, _t, _noise, ambient) =>
      ambient === "lively" ? { ...shared, roll: FLAT, hop: -4, flex: -0.3 } : shared,
  },
};
