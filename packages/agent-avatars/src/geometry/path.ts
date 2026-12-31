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

function cosAt(i: number): number {
  if (i <= 18) return QUARTER_COS[i]!;
  if (i <= 36) return -QUARTER_COS[36 - i]!;
  if (i <= 54) return -QUARTER_COS[i - 36]!;
  return QUARTER_COS[72 - i]!;
}

function sinAt(i: number): number {
  if (i <= 18) return QUARTER_COS[18 - i]!;
  if (i <= 36) return QUARTER_COS[i - 18]!;
  if (i <= 54) return -QUARTER_COS[54 - i]!;
  return -QUARTER_COS[i - 54]!;
}

function directions(): { dx: readonly number[]; dy: readonly number[] } {
  if (cachedDirections) return cachedDirections;
  const dx = Array.from({ length: PROFILE_SAMPLES }, (_, i) => cosAt(i));
  const dy = Array.from({ length: PROFILE_SAMPLES }, (_, i) => sinAt(i));
  return (cachedDirections = { dx, dy });
}

const CACHE_LIMIT = 5000;
let cachedText: string[] | undefined;
let cachedParts: string[] | undefined;

function pathParts(): string[] {
  if (cachedParts) return cachedParts;
  // oxlint-disable-next-line unicorn/no-new-array -- Each slot is written by radialPath; avoid a separate fill pass.
  cachedParts = new Array<string>(PROFILE_SAMPLES + 2);
  cachedParts[PROFILE_SAMPLES + 1] = "Z";
  return cachedParts;
}

function formatHundredths(hundredths: number): string {
  const size = Math.abs(hundredths);
  const whole = Math.trunc(size / 100);
  const part = size - whole * 100;
  const sign = hundredths < 0 ? "-" : "";
  if (part === 0) return `${sign}${whole}`;
  if (part % 10 === 0) return `${sign}${whole}.${part / 10}`;
  return `${sign}${whole}.${part < 10 ? "0" : ""}${part}`;
}

export function fmt(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The text of `fmt(value)`, built from its whole hundredths: converting a fractional number
 * to text is slow, and paths convert many. Common avatar coordinates are cached lazily;
 * outside the fast range it falls back to the number's own text.
 */
export function fmtText(value: number): string {
  const hundredths = Math.round(value * 100);
  if (hundredths >= -CACHE_LIMIT && hundredths <= CACHE_LIMIT) {
    cachedText ??= Array.from({ length: CACHE_LIMIT * 2 + 1 }, () => "");
    return (cachedText[hundredths + CACHE_LIMIT] ||= formatHundredths(hundredths));
  }
  if (!(hundredths > -1e7 && hundredths < 1e7)) return `${hundredths / 100}`;
  return formatHundredths(hundredths);
}

export function radialPath(radii: readonly number[], radius: number): string {
  const { dx, dy } = directions();
  const count = radii.length;
  // Slide a four-point window around the closed curve instead of storing two coordinate arrays.
  const last = count - 1;
  const first = (radii[0] ?? 0) * radius;
  const second = count > 1 ? (radii[1] ?? 0) * radius : first;
  let prevX = (radii[last] ?? 0) * radius * (dx[last] ?? 1);
  let prevY = (radii[last] ?? 0) * radius * (dy[last] ?? 0);
  let x = first;
  let y = 0;
  let nextX = count > 1 ? second * dx[1]! : first;
  let nextY = count > 1 ? second * dy[1]! : 0;
  const parts =
    count === PROFILE_SAMPLES
      ? pathParts()
      : // oxlint-disable-next-line unicorn/no-new-array -- Each slot is written below; avoid a separate fill pass.
        new Array<string>(count + 2);
  parts[0] = `M${fmtText(x)} 0`;
  for (let i = 0; i < count; i++) {
    const j = (i + 2) % count;
    const r = (radii[j] ?? 0) * radius;
    const afterX = r * (dx[j] ?? 1);
    const afterY = r * (dy[j] ?? 0);
    const c1x = x + (nextX - prevX) / 6;
    const c1y = y + (nextY - prevY) / 6;
    const c2x = nextX - (afterX - x) / 6;
    const c2y = nextY - (afterY - y) / 6;
    parts[i + 1] =
      `C${fmtText(c1x)} ${fmtText(c1y)} ${fmtText(c2x)} ${fmtText(c2y)} ${fmtText(nextX)} ${fmtText(nextY)}`;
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
