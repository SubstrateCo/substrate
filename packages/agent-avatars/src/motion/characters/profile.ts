import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { clamp, TAU } from "../math.ts";
import type { BodyCharacter } from "./character.ts";

const UNSET = Symbol("unset");

/** Computes and caches a value on first access. */
export function lazy<T>(build: () => T): () => T {
  let value: T | typeof UNSET = UNSET;
  return () => {
    if (value === UNSET) value = build();
    return value;
  };
}

/** One value per profile sample, from the angle of the sample (0 is right, a quarter turn is down). */
export function profile<T>(value: (angle: number, index: number) => T): T[] {
  const out = Array.from<T>({ length: PROFILE_SAMPLES });
  for (let i = 0; i < PROFILE_SAMPLES; i++) out[i] = value(profileAngle(i), i);
  return out;
}

/** Returns `out` resized to `length` when provided, or allocates a fresh array of `length`. */
export function outlineTarget(length: number, out?: number[]): number[] {
  if (out) {
    if (out.length !== length) out.length = length;
    return out;
  }
  // oxlint-disable-next-line unicorn/no-new-array -- Callers fill every slot; avoid a separate fill pass.
  return new Array<number>(length);
}

/** Unit circle cos/sin at each profile angle, computed lazily on first use. */
export const unitCircle = lazy(() => ({
  cos: profile(Math.cos),
  sin: profile(Math.sin),
}));

export interface ScaledOutlineOptions {
  /** Symmetric clamp limit applied to `flex` before scaling. */
  cap: number;
  /** Multiplier for positive `flex` (defaults to 1 when `negative` is set). */
  positive?: number;
  /** Multiplier for negative `flex` (defaults to 1 when `positive` is set). */
  negative?: number;
  /** Custom mapping from clamped `flex` to the weight multiplier. */
  scale?: (flex: number) => number;
}

/** Scales each radius by `1 + reach * weight[i]`, returning `base` unchanged when `flex` is 0. */
export function scaledOutline(
  weights: () => readonly number[],
  { cap, positive, negative, scale }: ScaledOutlineOptions,
): NonNullable<BodyCharacter["outline"]> {
  return (base, { flex }, scratch) => {
    if (flex === 0) return base;
    const w = weights();
    const clamped = clamp(flex, -cap, cap);
    let reach: number;
    if (scale) {
      reach = scale(clamped);
    } else if (positive !== undefined || negative !== undefined) {
      reach = clamped > 0 ? clamped * (positive ?? 1) : clamped * (negative ?? 1);
    } else {
      reach = clamped;
    }
    const out = outlineTarget(base.length, scratch);
    for (let i = 0; i < base.length; i++) {
      out[i] = (base[i] ?? 0) * (1 + reach * (w[i] ?? 0));
    }
    return out;
  };
}

/** The radius of a profile at any angle, on a smooth curve through its samples. */
export function radiusAt(radii: readonly number[], angle: number): number {
  const count = radii.length;
  const position = ((((angle / TAU) % 1) + 1) % 1) * count;
  const index = Math.floor(position);
  const t = position - index;
  const a = radii[(index - 1 + count) % count] ?? 0;
  const b = radii[index % count] ?? 0;
  const c = radii[(index + 1) % count] ?? 0;
  const d = radii[(index + 2) % count] ?? 0;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/** The profile turned clockwise by `angle`. Writes into `out` when provided. */
export function turned(radii: readonly number[], angle: number, out?: number[]): number[] {
  const count = radii.length;
  const target = outlineTarget(PROFILE_SAMPLES, out);
  if (count !== PROFILE_SAMPLES) {
    for (let i = 0; i < PROFILE_SAMPLES; i++) {
      target[i] = radiusAt(radii, profileAngle(i) - angle);
    }
    return target;
  }
  // A uniform rotation shares one fractional offset and four Catmull-Rom weights across all samples.
  const offset = ((((-angle / TAU) % 1) + 1) % 1) * count;
  const floored = Math.floor(offset);
  const shift = floored % count;
  const t = offset - floored;
  const t2 = t * t;
  const t3 = t2 * t;
  const w0 = 0.5 * (-t + 2 * t2 - t3);
  const w1 = 1 + 0.5 * (-5 * t2 + 3 * t3);
  const w2 = 0.5 * (t + 4 * t2 - 3 * t3);
  const w3 = 0.5 * (-t2 + t3);
  let a = radii[(shift - 1 + count) % count] ?? 0;
  let b = radii[shift] ?? 0;
  let c = radii[(shift + 1) % count] ?? 0;
  let next = (shift + 2) % count;
  for (let i = 0; i < count; i++) {
    const d = radii[next] ?? 0;
    target[i] = w0 * a + w1 * b + w2 * c + w3 * d;
    a = b;
    b = c;
    c = d;
    next++;
    if (next === count) next = 0;
  }
  return target;
}
