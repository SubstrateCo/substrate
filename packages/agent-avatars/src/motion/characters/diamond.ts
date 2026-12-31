import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil, wakeEyes } from "../gestures/gestures.ts";
import { clamp01, easeOutCubic, smoothstep, TAU } from "../math.ts";
import { HAPPY_PERIOD } from "../moods.ts";
import type { MoodPose } from "../pose.ts";
import { defineCharacter, livelyPivot, pivotOnPoint, spinThen, whenLively } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

/** From the centre down to the point the diamond stands on, in view units. */
const pivot = lazy(() => BODY_RADIUS * bodyGeometry("diamond").bottom);
/** How far flex 1 pushes each point out, in body radii. */
const SHARPEN = 0.08;
/** At flex -1 the outline goes this far toward a round shape of radius `ROUND`. */
const DULL = 0.55;
const ROUND = 0.86;
/** Weight of each sample by its nearness to one of the four points. */
const points = lazy(() => profile((angle) => Math.max(0, Math.cos(4 * angle)) ** 6));
/** An eighth of a turn: the square on its corner comes to rest on a flat side. */
const FLAT = Math.PI / 4;
/** How far fast spinning sharpens the points. */
const SPIN_SHARP = 0.5;
/** Drowsy leans this many times the shared droop. */
const DROWSY_LEAN = 2.5;

/**
 * A roll about the bottom point instead of the centre: the centre swings sideways and dips,
 * so the point stays where it stands.
 */
const onPoint = (roll: number) => pivotOnPoint(roll, pivot());

/** A rock that dies away: `rocks` half swings, the first one `lean` radians. */
const teeter = (p: number, lean: number, rocks: number) =>
  lean * Math.sin(Math.PI * rocks * p) * (1 - p) ** 2;

/** The mood pose, balanced on the point at `roll`. */
function balance(pose: Partial<MoodPose>, roll: number): Partial<MoodPose> {
  const point = onPoint(roll);
  return { ...pose, roll, x: (pose.x ?? 0) + point.x, hop: (pose.hop ?? 0) + point.hop };
}

export const diamond = defineCharacter({
  // The points sharpen when alert and dull when low.
  outline(base, { flex }, out) {
    if (flex === 0) return base;
    const pts = points();
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const r = base[i] ?? 0;
      target[i] = flex >= 0 ? r + flex * SHARPEN * (pts[i] ?? 0) : r - flex * DULL * (ROUND - r);
    }
    return target;
  },
  // Hard and exact: no squash give, a quick roll that corrects itself with a small overshoot.
  springs: {
    // Roll and x share one spring, so a mood's lean and its pivot move together and the point stays put.
    rollX: [200, 17],
    yaw: [140, 12],
    squash: [500, 40],
    flex: [300, 22],
  },
  motions: {
    // A top: spun fast, it slows, and as it slows it wobbles on its point until it steadies.
    spin: {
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
    },
    spinBounce: spinThen({
      spin: 0.7,
      after: 0.9,
      spinDelta: (u) => ({ yaw: TAU * easeOutCubic(u), flex: SPIN_SHARP * Math.sin(Math.PI * u) }),
      follow: (s) => {
        if (s < 0.4) {
          const up = Math.sin((Math.PI * s) / 0.4);
          return { yaw: TAU, hop: 7 * up, flex: 0.6 * up };
        }
        return { yaw: TAU, ...onPoint(teeter((s - 0.4) / 0.5, 0.12, 3)) };
      },
    }),
    // Spun up hard, the top runs down and its wobble grows wide before it dies.
    spinDizzy: spinThen({
      spin: 0.8,
      after: 1.4,
      // Two turns speeding up, then one slowing down at the same speed where they meet.
      spinDelta: (u) => ({ yaw: 2 * TAU * u ** 2 }),
      follow: (s, phase) => {
        const q = clamp01(phase);
        const wobble = smoothstep(0, 0.25, q) * (1 - q) ** 1.5;
        const spinPhase = 7 * s + 5 * s * s;
        return {
          yaw: 2 * TAU + TAU * easeOutCubic(clamp01(s / 0.6)),
          pitch: 0.15 * Math.cos(spinPhase) * wobble,
          ...onPoint(0.28 * Math.sin(spinPhase) * wobble),
          openL: 1 - wobble * (0.45 + 0.15 * Math.sin(21 * s)),
          openR: 1 - wobble * (0.45 + 0.15 * Math.sin(21 * s + 1)),
        };
      },
    }),
    wiggle: { duration: 1, delta: (p) => onPoint(teeter(p, 0.18, 5)) },
    // Sorry: it nearly tips over, catches itself, and rocks back upright.
    slump: { duration: 1.2, delta: (p) => onPoint(teeter(p, 0.6, 2.5)) },
    // Off its side and back onto the point, landing with a small teeter.
    wake: {
      duration: 0.8,
      delta: (p) => {
        const eyes = wakeEyes(p);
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
      delta: (p, params) => ({
        ...onPoint(teeter(p, 0.22 * params.x, 3)),
        ...pokeRecoil(p, params),
        flex: 0.7 * (1 - p) ** 3,
      }),
    },
  },
  moods: {
    // Small leans that it keeps correcting; the roll spring adds the little overshoot.
    waiting: livelyPivot(onPoint, { roll: (_shared, t, noise) => noise.step(41, t, 2.4) * 0.035 }),
    // Lands leaning to one side, rights itself, and leans the other way on the next hop.
    happy: (shared, t, _noise, ambient) => {
      const pose = { ...shared, squashX: 1, squashY: 1, flex: ((shared.hop ?? 0) / 6) * 0.5 };
      return ambient === "lively"
        ? balance(pose, 0.1 * Math.sin((Math.PI * t) / HAPPY_PERIOD))
        : pose;
    },
    surprised: (shared, t) => ({
      ...shared,
      squashX: 1,
      squashY: 1,
      flex: 0.3 + 0.6 * Math.exp(-2 * t),
    }),
    focused: 0.35,
    sorry: (shared, _t, _noise, ambient) => {
      const pose = { ...shared, flex: -0.6 };
      return ambient === "lively" ? balance(pose, 0.1) : pose;
    },
    // A wobbling top: the shared circling of roll, yaw and pitch, pivoted on the point. The
    // pivot already swings the top further, so the lean is smaller than the shared one.
    dizzy: livelyPivot(onPoint, {
      roll: (shared) => (shared.roll ?? 0) * 0.75,
      replace: true,
    }),
    // It leans further as it nods off: the shared droop, larger and on the point.
    drowsy: livelyPivot(onPoint, { roll: (shared) => (shared.roll ?? 0) * DROWSY_LEAN }),
    // Too sleepy to balance: it lies down on a flat side as a plain square.
    asleep: whenLively((shared) => ({ ...shared, roll: FLAT, hop: -4, flex: -0.3 })),
  },
});
