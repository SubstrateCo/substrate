import { MOODS, type Mood } from "../../config/presets.ts";
import { BODY_RADIUS } from "../../geometry/bodies.ts";
import type { Ambient, Kick } from "../gestures/choreography.ts";
import { MOTIONS, type Motion, type MotionParams, type MotionSpec } from "../gestures/gestures.ts";
import { easeInOutCubic, smoothstep, TAU } from "../math.ts";
import type { Noise } from "../noise.ts";
import { POSE_KEYS, type MoodPose, type Pose, type PoseDelta } from "../pose.ts";
import type { SpringConfig } from "../spring.ts";
import type { BodyCharacter, MoodAdjust } from "./character.ts";

export type SpringEntry = readonly [stiffness: number, damping: number] | SpringConfig;

export type CharacterSprings = Partial<Record<keyof Pose, SpringEntry>> & {
  /** Sets `squashX` and `squashY` to the same spring. */
  squash?: SpringEntry;
  /** Sets `roll` and `x` to the same spring so a floor pivot stays in sync. */
  rollX?: SpringEntry;
};

export type MoodSpec = number | Partial<MoodPose> | MoodAdjust;

export interface CharacterSpec {
  outline?: BodyCharacter["outline"];
  tempo?: BodyCharacter["tempo"];
  motions?: BodyCharacter["motions"];
  moods?: Partial<Record<Mood, MoodSpec>>;
  ambient?: BodyCharacter["ambient"];
  springs?: CharacterSprings;
}

function toSpringConfig(entry: SpringEntry): SpringConfig {
  return "stiffness" in entry ? entry : { stiffness: entry[0], damping: entry[1] };
}

function compileSprings(spec: CharacterSprings): Partial<Record<keyof Pose, SpringConfig>> {
  const out: Partial<Record<keyof Pose, SpringConfig>> = {};
  if (spec.squash) {
    const config = toSpringConfig(spec.squash);
    out.squashX = config;
    out.squashY = config;
  }
  if (spec.rollX) {
    const config = toSpringConfig(spec.rollX);
    out.roll = config;
    out.x = config;
  }
  for (const key of POSE_KEYS) {
    const entry = spec[key];
    if (entry !== undefined) out[key] = toSpringConfig(entry);
  }
  return out;
}

function compileMoodEntry(entry: MoodSpec): MoodAdjust {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Character mood DSL accepts a MoodAdjust function, constant flex number, or static pose patch.
  if (typeof entry === "function") return entry;
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Character mood DSL distinguishes numeric flex shorthand from Partial<MoodPose>.
  if (typeof entry === "number") return (shared) => ({ ...shared, flex: entry });
  return (shared) => ({ ...shared, ...entry });
}

function compileMoods(spec: Partial<Record<Mood, MoodSpec>>): Partial<Record<Mood, MoodAdjust>> {
  const out: Partial<Record<Mood, MoodAdjust>> = {};
  for (const mood of MOODS) {
    const entry = spec[mood];
    if (entry !== undefined) out[mood] = compileMoodEntry(entry);
  }
  return out;
}

/** Compiles declarative character shorthand (`moods`, `springs`) into a `BodyCharacter`. */
export function defineCharacter(spec: CharacterSpec): BodyCharacter {
  const character: BodyCharacter = {};
  if (spec.outline) character.outline = spec.outline;
  if (spec.tempo) character.tempo = spec.tempo;
  if (spec.motions) character.motions = spec.motions;
  if (spec.moods) character.moods = compileMoods(spec.moods);
  if (spec.ambient) character.ambient = spec.ambient;
  if (spec.springs) character.springs = compileSprings(spec.springs);
  return character;
}

export type AmbientItem = Motion | Kick | { motion: Motion } | { kick: Kick };

function toAmbientPick(item: AmbientItem): { motion: Motion } | { kick: Kick } {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Ambient shorthand compiles motion names while passing Kick/AmbientPick objects through.
  if (typeof item === "string") return { motion: item };
  if ("channel" in item) return { kick: item };
  return item;
}

/** Builds an `Ambient` schedule; motion strings compile to `{ motion }` and `Kick` objects to `{ kick }`. */
export function ambient(
  every: readonly [number, number],
  picks: readonly AmbientItem[],
  space?: readonly AmbientItem[],
): Ambient {
  const compiledPicks = picks.map(toAmbientPick);
  return space
    ? { every, picks: compiledPicks, space: space.map(toAmbientPick) }
    : { every, picks: compiledPicks };
}

/**
 * Runs a mood override only when `ambient === "lively"`.
 * When quiet, returns `shared` unchanged or merges `quiet` (a constant `flex` or pose patch).
 */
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

/** Scales `squashX` and `squashY` around `rest` (1 for mood poses, 0 for motion deltas). */
export function scaleSquash<T extends Partial<MoodPose> | PoseDelta>(
  pose: T,
  factor: number,
  rest = 1,
): T {
  const out = { ...pose };
  if (pose.squashX !== undefined) {
    out.squashX = rest === 0 ? pose.squashX * factor : rest + (pose.squashX - rest) * factor;
  }
  if (pose.squashY !== undefined) {
    out.squashY = rest === 0 ? pose.squashY * factor : rest + (pose.squashY - rest) * factor;
  }
  return out;
}

function resolveMotion(base: Motion | MotionSpec): MotionSpec {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Combinators accept either a shared motion name or an authored MotionSpec.
  return typeof base === "string" ? MOTIONS[base] : base;
}

/** Wraps a shared motion (by name or spec) and merges extra delta channels on top. */
export function extendMotion(
  base: Motion | MotionSpec,
  extra: (shared: PoseDelta, p: number, params: MotionParams) => PoseDelta,
): MotionSpec {
  const spec = resolveMotion(base);
  return {
    duration: spec.duration,
    delta: (p, params) => {
      const shared = spec.delta(p, params);
      return { ...shared, ...extra(shared, p, params) };
    },
  };
}

/** Wraps a shared motion (by name or spec) and sets its `flex` channel. */
export function withFlex(
  base: Motion | MotionSpec,
  flex: (p: number, shared: PoseDelta, params: MotionParams) => number,
): MotionSpec {
  return extendMotion(base, (shared, p, params) => ({ flex: flex(p, shared, params) }));
}

/** Wraps a shared motion (by name or spec) and scales its squash deltas by `factor`. */
export function stiffMotion(base: Motion | MotionSpec, factor: number): MotionSpec {
  const spec = resolveMotion(base);
  return {
    duration: spec.duration,
    delta: (p, params) => scaleSquash(spec.delta(p, params), factor, 0),
  };
}

/** Standard 1.8 s peek envelope (`yaw: -0.5 * e`, `gazeX: -0.7 * e`) plus body-specific lean/travel. */
export function peekMotion(body: (e: number) => PoseDelta, duration = 1.8): MotionSpec {
  return {
    duration,
    delta: (p) => {
      const e = smoothstep(0, 0.25, p) * (1 - smoothstep(0.75, 1, p));
      return { yaw: -0.5 * e, gazeX: -0.7 * e, ...body(e) };
    },
  };
}

export interface SpinThenOptions {
  spin: number;
  after: number;
  /** Spin hop height in view units (default 3) when `spinDelta` is omitted. */
  hop?: number;
  /** Custom spin segment delta for normalized phase `u` in `0..1`. */
  spinDelta?: (u: number) => PoseDelta;
  /** Follow-up segment receiving elapsed seconds `s` (0..after) and normalized phase `s / after`. */
  follow: (seconds: number, phase: number) => PoseDelta;
}

/** Plays a spin segment for `spin` seconds, then runs `follow` for `after` seconds. */
export function spinThen({ spin, after, hop = 3, spinDelta, follow }: SpinThenOptions): MotionSpec {
  const duration = spin + after;
  return {
    duration,
    delta: (p) => {
      const t = p * duration;
      if (t < spin) {
        const u = t / spin;
        return spinDelta
          ? spinDelta(u)
          : { yaw: easeInOutCubic(u) * TAU, hop: Math.sin(u * Math.PI) * hop };
      }
      const s = t - spin;
      return follow(s, s / after);
    },
  };
}

export interface FloorRoll {
  roll: number;
  x: number;
}

export interface FloorPivot extends FloorRoll {
  hop: number;
}

/** Turns a round body by `roll` and moves it the same arc along the floor (`x = radius * roll`). */
export function rollOnFloor(roll: number, radius = BODY_RADIUS): FloorRoll {
  return { roll, x: radius * roll };
}

/** Rotates about a point `radius` below the centre so that bottom point stays planted on the floor. */
export function pivotOnPoint(roll: number, radius = BODY_RADIUS): FloorPivot {
  return {
    roll,
    x: radius * Math.sin(roll),
    hop: -radius * (1 - Math.cos(roll)),
  };
}

export interface CornerArc {
  /** Horizontal distance from body centre to the corner circle's centre (positive). */
  x: number;
  /** Vertical distance from body centre down to the corner circle's centre. */
  y: number;
  /** Radius of the rounded corner arc. */
  radius: number;
}

/**
 * Rolls a flat-bottomed body onto a rounded bottom corner of arc `corner`.
 * Pass `corner` in view units, or in body radii with `scale = BODY_RADIUS`.
 */
export function pivotOnCorner(roll: number, corner: CornerArc, scale = 1): FloorPivot {
  const side = roll >= 0 ? 1 : -1;
  const cx = side * corner.x;
  const sin = Math.sin(roll);
  const lift = 1 - Math.cos(roll);
  const x = cx * lift + corner.y * sin + corner.radius * roll;
  const hop = cx * sin - corner.y * lift;
  return {
    roll,
    x: scale === 1 ? x : scale * x,
    hop: scale === 1 ? hop : scale * hop,
  };
}

export interface LivelyPivotOptions {
  /** Override the roll angle passed to `pivot` (defaults to `shared.roll ?? 0`). */
  roll?: (shared: Partial<MoodPose>, t: number, noise: Noise) => number;
  /** Replace `shared.x` / `shared.hop` instead of adding to them. */
  replace?: boolean;
}

/**
 * Applies a floor pivot to a mood's `roll` when `ambient === "lively"`,
 * adding the resulting `x` and `hop` offsets to `shared` (or replacing them when `replace` is true).
 */
export function livelyPivot(
  pivot: (roll: number) => PoseDelta,
  options?: LivelyPivotOptions,
): MoodAdjust {
  return (shared, t, noise, level) => {
    if (level !== "lively") return shared;
    const angle = options?.roll ? options.roll(shared, t, noise) : (shared.roll ?? 0);
    const placed = pivot(angle);
    if (options?.replace) return { ...shared, ...placed };
    const out: Partial<MoodPose> = { ...shared };
    if (placed.roll !== undefined) out.roll = placed.roll;
    if (placed.x !== undefined) out.x = (shared.x ?? 0) + placed.x;
    if (placed.hop !== undefined) out.hop = (shared.hop ?? 0) + placed.hop;
    return out;
  };
}

/** Unit parabola peaking at 1 when `phase = 0.5` and 0 at `0` and `1`. */
export const parabola = (phase: number): number => 4 * phase * (1 - phase);

export interface TimedStep {
  readonly seconds: number;
}

/** Total duration of a sequence of timed steps, plus an optional trailing tail. */
export function totalSeconds(steps: readonly TimedStep[], tail = 0): number {
  let sum = 0;
  for (const step of steps) sum += step.seconds;
  return sum + tail;
}

export interface ActiveStep<T extends TimedStep> {
  readonly step: T;
  readonly index: number;
  /** Normalized progress through `step` in `[0, 1)`. */
  readonly phase: number;
  /** Seconds elapsed since the start of `step`. */
  readonly elapsed: number;
}

/** Finds the step active at `seconds`, or `null` before 0 or after the last step. */
export function stepAt<T extends TimedStep>(
  steps: readonly T[],
  seconds: number,
): ActiveStep<T> | null {
  if (seconds < 0) return null;
  let t = seconds;
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]!;
    if (t < step.seconds) {
      return { step, index, phase: t / step.seconds, elapsed: t };
    }
    t -= step.seconds;
  }
  return null;
}
