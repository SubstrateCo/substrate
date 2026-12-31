import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { clamp, TAU } from "../math.ts";
import type { BodyCharacter } from "./character.ts";

const UNSET = Symbol("unset");
const wrapIndex = (angle: number, count: number) => ((((angle / TAU) % 1) + 1) % 1) * count;

export function lazy<T>(build: () => T): () => T {
  let value: T | typeof UNSET = UNSET;
  return () => (value === UNSET ? (value = build()) : value);
}

export const profile = <T>(value: (angle: number, index: number) => T): T[] =>
  Array.from({ length: PROFILE_SAMPLES }, (_, i) => value(profileAngle(i), i));

export function outlineTarget(length: number, out?: number[]): number[] {
  if (out) {
    if (out.length !== length) out.length = length;
    return out;
  }
  // oxlint-disable-next-line unicorn/no-new-array -- Callers fill every slot; avoid a separate fill pass.
  return new Array<number>(length);
}

export const unitCircle = lazy(() => ({ cos: profile(Math.cos), sin: profile(Math.sin) }));

export function lobeWave(cos: number, sin: number, cosP: number, sinP: number): number {
  const h = (1 + cos * cosP + sin * sinP) * 0.5;
  const h2 = h * h;
  return h2 * h2;
}

export function scaledOutline(
  weights: () => readonly number[],
  { cap, positive = 1, negative = 1 }: { cap: number; positive?: number; negative?: number },
): NonNullable<BodyCharacter["outline"]> {
  return (base, { flex }, scratch) => {
    if (flex === 0) return base;
    const w = weights();
    const clamped = clamp(flex, -cap, cap);
    const reach = clamped * (clamped > 0 ? positive : negative);
    const out = outlineTarget(base.length, scratch);
    for (let i = 0; i < base.length; i++) out[i] = (base[i] ?? 0) * (1 + reach * (w[i] ?? 0));
    return out;
  };
}

export function radiusAt(radii: readonly number[], angle: number): number {
  const count = radii.length;
  const position = wrapIndex(angle, count);
  const index = Math.floor(position);
  const t = position - index;
  const a = radii[(index - 1 + count) % count] ?? 0;
  const b = radii[index % count] ?? 0;
  const c = radii[(index + 1) % count] ?? 0;
  const d = radii[(index + 2) % count] ?? 0;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

export function turned(radii: readonly number[], angle: number, out?: number[]): number[] {
  const count = radii.length;
  const target = outlineTarget(PROFILE_SAMPLES, out);
  if (count !== PROFILE_SAMPLES) {
    for (let i = 0; i < PROFILE_SAMPLES; i++) target[i] = radiusAt(radii, profileAngle(i) - angle);
    return target;
  }
  const offset = wrapIndex(-angle, count);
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
    if (++next === count) next = 0;
  }
  return target;
}
