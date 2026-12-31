import { PROFILE_SAMPLES } from "./bodies.ts";

// Exact cosines for 0°..90° in 5° steps (72 samples around the circle), avoiding trig calls at
// module load and on the first path render.
const QUARTER_COS = [
  1, 0.9961946980917455, 0.984807753012208, 0.9659258262890683, 0.9396926207859084,
  0.9063077870366499, 0.8660254037844387, 0.8191520442889918, 0.766044443118978, 0.7071067811865476,
  0.6427876096865394, 0.5735764363510462, 0.5, 0.42261826174069944, 0.3420201433256688,
  0.25881904510252096, 0.17364817766693041, 0.08715574274765814, 0,
] as const;

let cachedDirections: { dx: readonly number[]; dy: readonly number[] } | undefined;

export function directions(): { dx: readonly number[]; dy: readonly number[] } {
  if (cachedDirections) return cachedDirections;
  const dx = Array.from({ length: PROFILE_SAMPLES }, (_, i) => {
    if (i <= 18) return QUARTER_COS[i]!;
    if (i <= 36) return -QUARTER_COS[36 - i]!;
    if (i <= 54) return -QUARTER_COS[i - 36]!;
    return QUARTER_COS[72 - i]!;
  });
  const dy = dx.map((_, i) => dx[(i + 54) % PROFILE_SAMPLES]! || 0);
  return (cachedDirections = { dx, dy });
}

const CACHE_LIMIT = 5000;
const cachedText: string[] = [];
const cachedParts: string[] = [];

export const fmt = (value: number): number => Math.round(value * 100) / 100;

/** Lazily cached text of `fmt(value)` for common avatar coordinates. */
export function fmtText(value: number): string {
  const h = Math.round(value * 100);
  if (h >= -CACHE_LIMIT && h <= CACHE_LIMIT) return (cachedText[h + CACHE_LIMIT] ??= `${h / 100}`);
  return `${h / 100}`;
}

export function radialPath(radii: readonly number[], radius: number): string {
  const { dx, dy } = directions();
  const count = radii.length;
  const last = count - 1;
  const n1 = count > 1 ? 1 : 0;
  const rLast = (radii[last] ?? 0) * radius;
  const r1 = (radii[n1] ?? 0) * radius;
  let prevX = rLast * (dx[last] ?? 1);
  let prevY = rLast * (dy[last] ?? 0);
  let x = (radii[0] ?? 0) * radius;
  let y = 0;
  let nextX = r1 * dx[n1]!;
  let nextY = r1 * dy[n1]!;
  const parts = count === PROFILE_SAMPLES ? cachedParts : [];
  parts[0] = `M${fmtText(x)} 0`;
  for (let i = 0; i < count; i++) {
    const j = (i + 2) % count;
    const r = (radii[j] ?? 0) * radius;
    const afterX = r * (dx[j] ?? 1);
    const afterY = r * (dy[j] ?? 0);
    parts[i + 1] =
      `C${fmtText(x + (nextX - prevX) / 6)} ${fmtText(y + (nextY - prevY) / 6)} ${fmtText(nextX - (afterX - x) / 6)} ${fmtText(nextY - (afterY - y) / 6)} ${fmtText(nextX)} ${fmtText(nextY)}`;
    prevX = x;
    prevY = y;
    x = nextX;
    y = nextY;
    nextX = afterX;
    nextY = afterY;
  }
  parts[count + 1] = "Z";
  return parts.join("");
}
