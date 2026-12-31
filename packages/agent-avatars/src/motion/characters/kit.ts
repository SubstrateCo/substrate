import { MOODS, type Mood } from "../../config/presets.ts";
import { BODY_RADIUS } from "../../geometry/bodies.ts";
import type { Ambient, Kick } from "../gestures/choreography.ts";
import { MOTIONS, type Motion, type MotionParams, type MotionSpec } from "../gestures/gestures.ts";
import { bump, easeInOutCubic, TAU, window } from "../math.ts";
import type { Noise } from "../noise.ts";
import { POSE_KEYS, type MoodPose, type Pose, type PoseDelta } from "../pose.ts";
import type { SpringConfig } from "../spring.ts";
import type { BodyCharacter, MoodAdjust } from "./character.ts";

type SpringEntry = readonly [stiffness: number, damping: number];
type CharacterSprings = Partial<Record<keyof Pose, SpringEntry>> & {
  squash?: SpringEntry;
  rollX?: SpringEntry;
};
type MoodSpec = number | Partial<MoodPose> | MoodAdjust;

function compileSprings(spec: CharacterSprings): Partial<Record<keyof Pose, SpringConfig>> {
  const out: Partial<Record<keyof Pose, SpringConfig>> = {};
  const set = (keys: readonly (keyof Pose)[], entry?: SpringEntry) => {
    if (!entry) return;
    const config = { stiffness: entry[0], damping: entry[1] };
    for (const key of keys) out[key] = config;
  };
  set(["squashX", "squashY"], spec.squash);
  set(["roll", "x"], spec.rollX);
  for (const key of POSE_KEYS) set([key], spec[key]);
  return out;
}

function compileMoodEntry(entry: MoodSpec): MoodAdjust {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Character mood DSL accepts a MoodAdjust function, constant flex number, or static pose patch.
  if (typeof entry === "function") return entry;
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Character mood DSL distinguishes numeric flex shorthand from Partial<MoodPose>.
  if (typeof entry === "number") return (shared) => ({ ...shared, flex: entry });
  return (shared) => ({ ...shared, ...entry });
}

export function defineCharacter({
  moods,
  springs,
  ...rest
}: Omit<BodyCharacter, "moods" | "springs"> & {
  moods?: Partial<Record<Mood, MoodSpec>>;
  springs?: CharacterSprings;
}): BodyCharacter {
  const character: BodyCharacter = { ...rest };
  if (moods) {
    const compiled: Partial<Record<Mood, MoodAdjust>> = {};
    for (const mood of MOODS) {
      const entry = moods[mood];
      if (entry !== undefined) compiled[mood] = compileMoodEntry(entry);
    }
    character.moods = compiled;
  }
  if (springs) character.springs = compileSprings(springs);
  return character;
}

const toAmbientPick = (item: Motion | Kick): { motion: Motion } | { kick: Kick } =>
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Ambient shorthand compiles motion names while wrapping Kick objects.
  typeof item === "string" ? { motion: item } : { kick: item };

export function ambient(
  every: readonly [number, number],
  picks: readonly (Motion | Kick)[],
  space?: readonly (Motion | Kick)[],
): Ambient {
  const out: Ambient = { every, picks: picks.map(toAmbientPick) };
  if (space) out.space = space.map(toAmbientPick);
  return out;
}

export function whenLively(
  lively: (shared: Partial<MoodPose>, t: number, noise: Noise) => Partial<MoodPose>,
  quiet?: number | Partial<MoodPose>,
): MoodAdjust {
  const fallback = quiet === undefined ? undefined : compileMoodEntry(quiet);
  return (shared, t, noise, level) => {
    if (level === "lively") return lively(shared, t, noise);
    return fallback ? fallback(shared, t, noise, level) : shared;
  };
}

export function scaleSquash<T extends Partial<MoodPose> | PoseDelta>(
  pose: T,
  factor: number,
  rest = 1,
): T {
  const out = { ...pose };
  if (pose.squashX !== undefined) out.squashX = rest + (pose.squashX - rest) * factor;
  if (pose.squashY !== undefined) out.squashY = rest + (pose.squashY - rest) * factor;
  return out;
}

export const rigid =
  (factor: number): MoodAdjust =>
  (shared) =>
    scaleSquash(shared, factor);

export const motion = (duration: number, delta: MotionSpec["delta"]): MotionSpec => ({
  duration,
  delta,
});

export function extendMotion(
  base: Motion,
  extra: (shared: PoseDelta, p: number, params: MotionParams) => PoseDelta,
): MotionSpec {
  const spec = MOTIONS[base];
  return motion(spec.duration, (p, params) => {
    const shared = spec.delta(p, params);
    return { ...shared, ...extra(shared, p, params) };
  });
}

export const withFlex = (
  base: Motion,
  flex: (p: number, shared: PoseDelta, params: MotionParams) => number,
): MotionSpec => extendMotion(base, (shared, p, params) => ({ flex: flex(p, shared, params) }));

export function stiffMotion(base: Motion, factor: number): MotionSpec {
  const spec = MOTIONS[base];
  return motion(spec.duration, (p, params) => scaleSquash(spec.delta(p, params), factor, 0));
}

export const peekMotion = (body: (e: number) => PoseDelta): MotionSpec =>
  motion(1.8, (p) => {
    const e = window(p, 0, 0.25, 0.75, 1);
    return { yaw: -0.5 * e, gazeX: -0.7 * e, ...body(e) };
  });

export function spinThen({
  spin,
  after,
  hop = 3,
  spinDelta,
  follow,
}: {
  spin: number;
  after: number;
  hop?: number;
  spinDelta?: (u: number) => PoseDelta;
  follow: (seconds: number, phase: number) => PoseDelta;
}): MotionSpec {
  const duration = spin + after;
  return motion(duration, (p) => {
    const t = p * duration;
    if (t < spin) {
      const u = t / spin;
      return spinDelta
        ? spinDelta(u)
        : { yaw: easeInOutCubic(u) * TAU, hop: Math.sin(u * Math.PI) * hop };
    }
    const s = t - spin;
    return follow(s, s / after);
  });
}

export const rollOnFloor = (roll: number) => ({ roll, x: BODY_RADIUS * roll });

export const pivotOnPoint = (roll: number, radius = BODY_RADIUS) => ({
  roll,
  x: radius * Math.sin(roll),
  hop: -radius * (1 - Math.cos(roll)),
});

export function pivotOnCorner(
  roll: number,
  corner: { x: number; y: number; radius: number },
  scale = 1,
) {
  const cx = (roll >= 0 ? 1 : -1) * corner.x;
  const sin = Math.sin(roll);
  const lift = 1 - Math.cos(roll);
  return {
    roll,
    x: scale * (cx * lift + corner.y * sin + corner.radius * roll),
    hop: scale * (cx * sin - corner.y * lift),
  };
}

export function livelyPivot(
  pivot: (roll: number) => PoseDelta,
  options?: {
    roll?: (shared: Partial<MoodPose>, t: number, noise: Noise) => number;
    replace?: boolean;
  },
): MoodAdjust {
  return (shared, t, noise, level) => {
    if (level !== "lively") return shared;
    const placed = pivot(options?.roll ? options.roll(shared, t, noise) : (shared.roll ?? 0));
    if (options?.replace) return { ...shared, ...placed };
    const out: Partial<MoodPose> = { ...shared };
    if (placed.roll !== undefined) out.roll = placed.roll;
    if (placed.x !== undefined) out.x = (shared.x ?? 0) + placed.x;
    if (placed.hop !== undefined) out.hop = (shared.hop ?? 0) + placed.hop;
    return out;
  };
}

export const totalSeconds = (steps: readonly { readonly seconds: number }[], tail = 0) =>
  steps.reduce((sum, step) => sum + step.seconds, 0) + tail;

export function stepAt<T extends { readonly seconds: number }>(
  steps: readonly T[],
  seconds: number,
): { readonly step: T; readonly index: number; readonly phase: number } | null {
  if (seconds < 0) return null;
  let t = seconds;
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]!;
    if (t < step.seconds) return { step, index, phase: t / step.seconds };
    t -= step.seconds;
  }
  return null;
}

function stepSeries<T extends { readonly seconds: number }>(
  steps: readonly T[],
  active: (step: T, index: number, phase: number, scale: number) => PoseDelta,
  land?: (step: T, after: number, scale: number) => number,
  finish?: (impact: number, pose: PoseDelta, seconds: number, scale: number) => PoseDelta,
): (seconds: number, scale?: number) => PoseDelta {
  return (seconds, scale = 1) => {
    let start = 0;
    let impact = 0;
    let pose: PoseDelta = {};
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const phase = (seconds - start) / step.seconds;
      if (phase >= 0 && phase < 1) pose = active(step, i, phase, scale);
      start += step.seconds;
      if (land) impact += land(step, seconds - start, scale);
    }
    return finish ? { ...pose, ...finish(impact, pose, seconds, scale) } : pose;
  };
}

export const bounceSeries = <T extends { readonly height: number; readonly seconds: number }>(
  hops: readonly T[],
  options: {
    air?: (
      step: T,
      info: { index: number; phase: number; air: number; scale: number },
    ) => PoseDelta;
    land?: (step: T, after: number, scale: number) => number;
    finish?: (impact: number, pose: PoseDelta, seconds: number, scale: number) => PoseDelta;
  } = {},
) =>
  stepSeries(
    hops,
    (step, index, phase, scale) => {
      const air = 4 * phase * (1 - phase);
      return {
        hop: step.height * scale * air,
        ...options.air?.(step, { index, phase, air, scale }),
      };
    },
    options.land,
    options.finish,
  );

export const rockSeries = (
  rocks: readonly { readonly angle: number; readonly seconds: number }[],
  tip: (angle: number) => PoseDelta,
  land?: { width: number; delta: (impact: number) => PoseDelta },
) =>
  stepSeries(
    rocks,
    ({ angle }, _i, phase, scale) => tip(angle * scale * Math.sin(phase * Math.PI)),
    land && (({ angle }, after, scale) => Math.abs(angle * scale) * bump(after, 0, land.width)),
    land && ((impact) => land.delta(impact)),
  );
