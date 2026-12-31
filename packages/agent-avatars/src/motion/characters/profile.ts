import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { TAU } from "../math.ts";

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

/** The radius of a profile at any angle, on a smooth curve through its samples. */
export function radiusAt(radii: readonly number[], angle: number): number {
  const count = radii.length;
  const position = ((((angle / TAU) % 1) + 1) % 1) * count;
  const index = Math.floor(position);
  const t = position - index;
  const at = (offset: number) => radii[(index + offset + count) % count] ?? 0;
  const a = at(-1);
  const b = at(0);
  const c = at(1);
  const d = at(2);
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/** The profile turned clockwise by `angle`. */
export function turned(radii: readonly number[], angle: number): number[] {
  return profile((sample) => radiusAt(radii, sample - angle));
}
