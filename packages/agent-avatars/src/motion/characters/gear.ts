import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { MOTIONS, type MotionSpec } from "../gestures/gestures.ts";
import type { MoodPose, PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";

const TAU = Math.PI * 2;
const TEETH = 8;
const CORE = 0.8;
const TOOTH = TAU / TEETH;
/**
 * Seconds per tooth at tempo 1. The tick's fastest moment keeps the steep tooth edges
 * inside the outline step limit.
 */
export const TICK_SECONDS = 3;
/** Weight of a tick's overshoot: 0.8 runs about 7% of a tooth past, then settles back. */
const OVERSHOOT = 0.8;
/** Turn added by flex 1. Flex is a spring, so the teeth may only crank a little. */
const CRANK = 0.18;
/** Share of the shared squash a steel body keeps. */
const RIGID = 0.3;

const SAMPLE_ANGLES = Array.from({ length: PROFILE_SAMPLES }, (_, i) => profileAngle(i));

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (x: number) => x * x * (3 - 2 * x);
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/** One escapement tick over u in 0..1: a slow start, one tooth of travel, a small overshoot. */
const tick = (u: number) =>
  u - Math.sin(TAU * u) / TAU + OVERSHOOT * Math.sin(Math.PI * u) ** 2 * u ** 4;

/** The gear's turn on its own clock, in whole teeth plus the current tick. */
function turnAt(clock: number): number {
  const teeth = clock / TICK_SECONDS;
  const whole = Math.floor(teeth);
  return (whole + tick(teeth - whole)) * TOOTH;
}

/** A click: a fast start that overshoots a little and settles, over x in 0..1. */
const click = (x: number) => {
  const s = clamp01(x) - 1;
  return 1 + 2.4 * s ** 3 + 1.4 * s ** 2;
};

/** A yaw turn in eight clicks, one tooth each. */
const ratchetYaw = (p: number) => {
  const steps = clamp01(p) * TEETH;
  const whole = Math.min(TEETH - 1, Math.floor(steps));
  return (whole + smoothstep(clamp01((steps - whole) / 0.7))) * TOOTH;
};

/** Keeps a share of a pose's squash: steel barely gives. */
function stiff<T extends Partial<MoodPose> | PoseDelta>(pose: T, rest: number): T {
  const out = { ...pose };
  if (pose.squashX !== undefined) out.squashX = rest + (pose.squashX - rest) * RIGID;
  if (pose.squashY !== undefined) out.squashY = rest + (pose.squashY - rest) * RIGID;
  return out;
}

const stiffMotion = (spec: MotionSpec): MotionSpec => ({
  duration: spec.duration,
  delta: (p, params) => stiff(spec.delta(p, params), 0),
});

/** The face turns in clicks while the teeth run ahead of it. */
const spin: MotionSpec = {
  duration: 1.1,
  delta: (p) => {
    const arc = Math.sin(p * Math.PI);
    return { yaw: ratchetYaw(p), hop: 2 * arc, flex: arc };
  },
};

/** Two ratchet clicks down, a hold, then a smooth release. Each click advances the teeth a notch. */
const nod: MotionSpec = {
  duration: 0.9,
  delta: (p) => {
    const notches = click(p / 0.14) + click((p - 0.25) / 0.14);
    const release = 1 - smoothstep(clamp01((p - 0.6) / 0.38));
    const down = notches * release;
    return { pitch: 0.14 * down, gazeY: 0.1 * down, flex: 0.45 * down };
  },
};

/** A stiff crouch, a gravity arc, and a hard stop with one small clank. */
const jump: MotionSpec = {
  duration: 1,
  delta: (p) => {
    if (p < 0.12) {
      const s = Math.sin(((p / 0.12) * Math.PI) / 2);
      return { squashY: -0.05 * s, squashX: 0.035 * s };
    }
    if (p < 0.62) {
      const phase = (p - 0.12) / 0.5;
      const release = 1 - smoothstep(clamp01(phase / 0.15));
      return {
        hop: 15 * 4 * phase * (1 - phase),
        squashY: -0.05 * release,
        squashX: 0.035 * release,
        gazeY: -0.3 * Math.sin(phase * Math.PI),
        flex: 0.6 * Math.sin(phase * Math.PI),
      };
    }
    const after = (p - 0.62) / 0.38;
    const clank = after < 0.3 ? Math.sin((after / 0.3) * Math.PI) : 0;
    const jolt = after < 0.2 ? Math.sin((after / 0.2) * Math.PI) : 0;
    return { hop: 1.2 * clank, squashY: -0.04 * jolt, squashX: 0.03 * jolt, flex: -0.3 * clank };
  },
};

/** A balance wheel: it rocks on its axle, with no give in the metal. */
const wiggle: MotionSpec = {
  duration: 1,
  delta: (p) => {
    const swing = Math.sin(p * TAU * 3) * (1 - p) ** 1.5;
    return { roll: 0.2 * swing, flex: 0.7 * swing };
  },
};

/** A struck gear: a small hard flinch, and the teeth ring away from the poke. */
const poke: MotionSpec = {
  duration: 0.7,
  delta: (p, { x, y }) => {
    const decay = (1 - p) ** 2;
    const ring = Math.cos(p * TAU * 3.5) * decay;
    return {
      squashY: -0.05 * ring,
      squashX: 0.035 * ring,
      yaw: x * 0.35 * decay,
      pitch: y * 0.3 * decay,
      flex: -Math.sign(x || 1) * 0.8 * Math.sin(p * TAU * 3.5) * decay,
      eyeKind: p < 0.35 ? "squeeze" : undefined,
    };
  },
};

export const gear: BodyCharacter = {
  outline(_base, { clock, flex }) {
    const turn = turnAt(clock) + CRANK * flex;
    const out = Array.from<number>({ length: PROFILE_SAMPLES });
    for (let i = 0; i < PROFILE_SAMPLES; i++) {
      const angle = (SAMPLE_ANGLES[i] ?? 0) - turn;
      const tooth = clamp01(0.5 + 1.6 * Math.cos(TEETH * (angle + Math.PI / 2)));
      out[i] = CORE + (1 - CORE) * tooth;
    }
    return out;
  },
  tempo: {
    asleep: 0,
    drowsy: 0.1,
    waiting: 0.25,
    listening: 0.3,
    reading: 0.4,
    writing: 0.6,
    focused: 0.6,
    sorry: 0.15,
    thinking: 1,
    working: 1.2,
    searching: 1.4,
    love: 1.6,
    happy: 3,
    dizzy: 4,
    // A jammed gear stops dead; a confused one runs backwards.
    surprised: 0,
    confused: -0.5,
  },
  motions: {
    spin,
    nod,
    jump,
    wiggle,
    poke,
    bounce: stiffMotion(MOTIONS.bounce),
    settle: stiffMotion(MOTIONS.settle),
    slump: stiffMotion(MOTIONS.slump),
  },
  moods: {
    happy: (shared) => stiff(shared, 1),
    sorry: (shared) => stiff(shared, 1),
    // The jam kicks the teeth back before they free up.
    surprised: (shared, t) => ({ ...stiff(shared, 1), flex: t < 0.4 ? -0.8 : 0 }),
    // The teeth click forward on each heartbeat.
    love: (shared, t) => {
      const p = (t % 1.1) / 1.1;
      return { ...shared, flex: 0.5 * (bump(p, 0.08, 0.06) + 0.6 * bump(p, 0.28, 0.06)) };
    },
  },
  springs: {
    squashX: { stiffness: 600, damping: 40 },
    squashY: { stiffness: 600, damping: 40 },
    roll: { stiffness: 220, damping: 26 },
    scale: { stiffness: 400, damping: 34 },
    flex: { stiffness: 320, damping: 30 },
  },
};
