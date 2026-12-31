import type { AvatarBody } from "../config/presets.ts";
import { directions } from "./path.ts";

export const PROFILE_SAMPLES = 72;
export const BODY_RADIUS = 33;

const PI = Math.PI;
const TAU = PI * 2;

type Point = readonly [number, number];
type Cubic = readonly [number, number, number, number, number, number, number, number];
type Circle = readonly [x: number, y: number, radius: number];
type BodySpec = readonly [() => readonly number[], number, (true | number)?, number?];

export interface BodyGeometry {
  radii: readonly number[];
  extentX: number;
  extentY: number;
  bottom: number;
  eyeY: number;
  faceScale?: number;
  /** Radius of the safe face area, independent of eye size. */
  faceRadius?: number;
}

const polar = (r: number, a: number): Point => [r * Math.cos(a), r * Math.sin(a)];
const mirrorX = (half: readonly Point[]): Point[] => [
  ...half,
  ...half.toReversed().map(([x, y]): Point => [-x, y]),
];
const parametric = (fn: (t: number) => Point): Point[] =>
  Array.from({ length: 160 }, (_, i) => fn((i / 160) * TAU));

function cast(fn: (rx: number, ry: number, i: number) => number): number[] {
  const { dx, dy } = directions();
  return dx.map((rx, i) => fn(rx, dy[i]!, i));
}

const radial = (outline: readonly Point[]) =>
  cast((rx, ry) =>
    outline.reduce((farthest, [ax, ay], j) => {
      const [bx, by] = outline[(j + 1) % outline.length]!;
      const ex = bx - ax;
      const ey = by - ay;
      const den = rx * ey - ry * ex;
      if (Math.abs(den) < 1e-12) return farthest;
      const t = (ax * ey - ay * ex) / den;
      const s = (ax * ry - ay * rx) / den;
      return t > 0 && s >= 0 && s <= 1 ? Math.max(farthest, t) : farthest;
    }, 0),
  );

const arc = (cx: number, cy: number, r: number, start: number, end: number, steps = 10) =>
  Array.from({ length: steps + 1 }, (_, i): Point => {
    const a = start + ((end - start) * i) / steps;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

const roundedPolygon = (sides: number, corner: number, rot = 0) => {
  const half = PI / sides;
  const reach = 1 - corner / Math.cos(half);
  return Array.from({ length: sides }, (_, k) => {
    const v = rot + k * 2 * half;
    return arc(reach * Math.cos(v), reach * Math.sin(v), corner, v - half, v + half);
  }).flat();
};

const cubic = (...curves: Cubic[]): Point[] =>
  curves.flatMap(([ax, ay, bx, by, cx, cy, dx, dy]) =>
    Array.from({ length: 40 }, (_, i): Point => {
      const t = i / 39;
      const s = 1 - t;
      return [
        s ** 3 * ax + 3 * s ** 2 * t * bx + 3 * s * t ** 2 * cx + t ** 3 * dx,
        s ** 3 * ay + 3 * s ** 2 * t * by + 3 * s * t ** 2 * cy + t ** 3 * dy,
      ];
    }),
  );

/** The outline of overlapping circles, seen from the centre. */
const circleUnion = (circles: readonly Circle[]) =>
  cast((rx, ry) =>
    circles.reduce((farthest, [cx, cy, r]) => {
      const along = cx * rx + cy * ry;
      const reach = r * r - (cx * cx + cy * cy) + along * along;
      return reach >= 0 ? Math.max(farthest, along + Math.sqrt(reach)) : farthest;
    }, 0),
  );

const lobes = (n: number, d: number, r: number, rot: number): Circle[] =>
  Array.from({ length: n }, (_, k) => [...polar(d, rot + (k * TAU) / n), r] as const);

function geometry([build, eyeY, core, passes = 0]: BodySpec): BodyGeometry {
  const { dx, dy } = directions();
  let cur = build();
  for (let p = 0; p < passes; p++) {
    cur = cur.map((r, i) => (cur[(i + 71) % 72]! + 2 * r + cur[(i + 1) % 72]!) / 4);
  }
  let extentX = 0;
  let top = 0;
  let bottom = 0;
  cur.forEach((r, i) => {
    extentX = Math.max(extentX, Math.abs(r * dx[i]!));
    top = Math.max(top, -r * dy[i]!);
    bottom = Math.max(bottom, r * dy[i]!);
  });
  const scale = 1 / Math.max(extentX, top, bottom);
  const radii = cur.map((r) => r * scale);
  const out: BodyGeometry = {
    radii,
    extentX: extentX * scale,
    extentY: Math.max(top, bottom) * scale,
    bottom: bottom * scale,
    eyeY,
  };
  if (core !== undefined) {
    out.faceRadius = Math.min(...radii) * 0.96;
    out.faceScale = core === true ? out.faceRadius / Math.min(out.extentX, out.extentY) : core;
  }
  return out;
}

function blobRadii(t: number): number[] {
  const { dx, dy } = directions();
  const wave = (amp: number, phase: number, k: number) => {
    const c = amp * Math.cos(phase);
    const s = amp * Math.sin(phase);
    return (i: number) => dy[(i * k) % 72]! * c + dx[(i * k) % 72]! * s;
  };
  const w3 = wave(0.05, 0.8 * t + 1, 3);
  const w5 = wave(0.035, 2 - 1.1 * t, 5);
  const w2 = wave(0.03, 0.6 * t + 4, 2);
  return dx.map((_, i) => (1 + w3(i) + w5(i) + w2(i)) / 1.1);
}

const from = (
  pts: () => readonly Point[],
  eyeY: number,
  core?: true | number,
  passes = 0,
): BodySpec => [() => radial(pts()), eyeY, core, passes];

const profiles: Partial<Record<AvatarBody, BodyGeometry>> = {};
const BODIES: Record<AvatarBody, BodySpec> = {
  circle: [() => cast(() => 1), -0.04],
  squircle: [() => cast((x, y) => (Math.abs(x) ** 4.2 + Math.abs(y) ** 4.2) ** (-1 / 4.2)), -0.04],
  pill: from(
    () => [...arc(0.3, 0, 0.7, -PI / 2, PI / 2, 18), ...arc(-0.3, 0, 0.7, PI / 2, PI * 1.5, 18)],
    0,
  ),
  blob: [() => blobRadii(0), -0.03],
  drop: from(
    () => parametric((t) => [Math.sin(t) * Math.sin(t / 2) ** 1.25 * 0.98, -Math.cos(t)]),
    0.24,
    undefined,
    3,
  ),
  hexagon: from(() => roundedPolygon(6, 0.22), 0),
  prism: from(() => roundedPolygon(3, 0.3, -PI / 2), 0.15),
  heart: from(
    () =>
      mirrorX(
        cubic(
          [0, -0.58, -0.6, -1.4, -1.4, -0.55, -0.78, 0.2],
          [-0.78, 0.2, -0.5, 0.52, -0.2, 0.82, 0, 1],
        ),
      ),
    -0.04,
    0.96,
  ),
  snowflake: from(
    () =>
      Array.from({ length: 6 }, (_, arm) => {
        const a = -PI / 2 + (arm * TAU) / 6;
        return [polar(0.62, a - PI / 6), polar(1, a - 0.14), polar(1, a + 0.14)];
      }).flat(),
    0,
    true,
  ),
  crystal: from(
    () =>
      mirrorX([
        [0, -1],
        [0.65, -0.38],
        [0.68, 0.42],
        [0, 1],
      ]),
    0,
    true,
  ),
  cloud: [
    () => {
      const { dy } = directions();
      return circleUnion([
        [-0.5, 0.2, 0.42],
        [-0.04, -0.14, 0.5],
        [0.5, 0.22, 0.4],
        [0, 0.2, 0.42],
      ]).map((r, i) => (dy[i]! > 0 ? Math.min(r, 0.58 / dy[i]!) : r));
    },
    0.04,
    undefined,
    1,
  ],
  star: from(
    () => Array.from({ length: 10 }, (_, k) => polar(k % 2 ? 0.58 : 1, -PI / 2 + (k * PI) / 5)),
    0.04,
    0.88,
    2,
  ),
  clover: [() => circleUnion(lobes(4, 0.55, 0.45, PI / 4)), 0, 0.92],
  shield: from(
    () =>
      mirrorX([
        [0, -0.9],
        ...arc(0.62, -0.7, 0.2, -PI / 2, 0),
        ...cubic([0.82, 0.05, 0.82, 0.55, 0.4, 0.85, 0, 1]),
      ]),
    -0.12,
    undefined,
    1,
  ),
  flower: [() => circleUnion(lobes(8, 0.66, 0.27, -PI / 2)), 0, 0.92],
  egg: from(
    () => parametric((t) => [0.8 * Math.cos(t) * (1 + 0.16 * Math.sin(t)), Math.sin(t)]),
    0.1,
  ),
  diamond: from(() => roundedPolygon(4, 0.2), 0, 0.92),
  gear: [
    () =>
      cast(
        (_, __, i) =>
          0.8 + 0.2 * Math.min(1, Math.max(0, 0.5 + 1.6 * directions().dx[(8 * i) % 72]!)),
      ),
    0,
    0.92,
  ],
  ghost: from(
    () => [
      ...arc(0, -0.16, 0.84, PI, TAU, 36),
      ...[0.56, 0, -0.56].flatMap((x) => arc(x, 0.7, 0.28, 0, PI)),
    ],
    -0.12,
    0.96,
  ),
};

export const bodyGeometry = (body: AvatarBody): BodyGeometry =>
  (profiles[body] ??= geometry(BODIES[body]));
export const bodyRadii = (body: AvatarBody, t: number): readonly number[] =>
  body === "blob" ? blobRadii(t) : bodyGeometry(body).radii;
export const profileAngle = (index: number): number => (index / PROFILE_SAMPLES) * TAU;
