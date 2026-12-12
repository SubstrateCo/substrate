import type { AvatarBody } from "../config/presets.ts";

export const PROFILE_SAMPLES = 72;
export const LUMEN_FACE_SCALE = 0.58 * 0.9 * 0.9;

const TAU = Math.PI * 2;
const ANGLES = Array.from({ length: PROFILE_SAMPLES }, (_, i) => (i / PROFILE_SAMPLES) * TAU);

type Point = readonly [number, number];
const ORIGIN: Point = [0, 0];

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

function radialFromOutline(outline: readonly Point[]): number[] {
  return ANGLES.map((angle) => {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let farthest = 0;
    for (let j = 0; j < outline.length; j++) {
      const [ax, ay] = outline[j] ?? ORIGIN;
      const [bx, by] = outline[(j + 1) % outline.length] ?? ORIGIN;
      const ex = bx - ax;
      const ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = (ax * ey - ay * ex) / den;
      const s = (ax * dy - ay * dx) / den;
      if (t > 0 && s >= 0 && s <= 1) farthest = Math.max(farthest, t);
    }
    return farthest;
  });
}

function arc(cx: number, cy: number, r: number, start: number, end: number, steps = 10): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = start + ((end - start) * i) / steps;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  });
}

function roundedPolygon(sides: number, radius: number, corner: number, rotation: number): Point[] {
  const half = Math.PI / sides;
  const inset = corner / Math.cos(half);
  return Array.from({ length: sides }, (_, k) => {
    const vertex = rotation + k * 2 * half;
    const cx = (radius - inset) * Math.cos(vertex);
    const cy = (radius - inset) * Math.sin(vertex);
    return arc(cx, cy, corner, vertex - half, vertex + half);
  }).flat();
}

function capsule(halfWidth: number, halfHeight: number): Point[] {
  const r = Math.min(halfWidth, halfHeight);
  return [
    ...arc(halfWidth - r, 0, r, -Math.PI / 2, Math.PI / 2, 18),
    ...arc(-(halfWidth - r), 0, r, Math.PI / 2, (Math.PI * 3) / 2, 18),
  ];
}

function teardrop(): Point[] {
  return Array.from({ length: 160 }, (_, i) => {
    const t = (i / 160) * TAU;
    const along = Math.cos(t);
    const across = Math.sin(t) * Math.sin(t / 2) ** 1.25;
    return [across * 0.98, -along] as const;
  });
}

function superellipse(exponent: number): number[] {
  return ANGLES.map(
    (a) =>
      (Math.abs(Math.cos(a)) ** exponent + Math.abs(Math.sin(a)) ** exponent) ** (-1 / exponent),
  );
}

function cubicOutline(curves: readonly (readonly Point[])[], steps: number): Point[] {
  return curves.flatMap(([a = ORIGIN, b = ORIGIN, c = ORIGIN, d = ORIGIN]) =>
    Array.from({ length: steps }, (_, i): Point => {
      const t = i / (steps - 1);
      const s = 1 - t;
      return [
        s ** 3 * a[0] + 3 * s ** 2 * t * b[0] + 3 * s * t ** 2 * c[0] + t ** 3 * d[0],
        s ** 3 * a[1] + 3 * s ** 2 * t * b[1] + 3 * s * t ** 2 * c[1] + t ** 3 * d[1],
      ];
    }),
  );
}

function heart(): Point[] {
  const curves: readonly (readonly Point[])[] = [
    [
      [0, -0.58],
      [-0.6, -1.4],
      [-1.4, -0.55],
      [-0.78, 0.2],
    ],
    [
      [-0.78, 0.2],
      [-0.5, 0.52],
      [-0.2, 0.82],
      [0, 1],
    ],
  ];
  const left = cubicOutline(curves, 40);
  return [...left, ...left.toReversed().map(([x, y]): Point => [-x, y])];
}

function snowflake(): Point[] {
  return Array.from({ length: 6 }, (_, arm) => {
    const angle = -Math.PI / 2 + (arm * TAU) / 6;
    return [
      [-Math.PI / 6, 0.62],
      [-0.14, 1],
      [0.14, 1],
    ].map(([offset = 0, radius = 1]): Point => [
      Math.cos(angle + offset) * radius,
      Math.sin(angle + offset) * radius,
    ]);
  }).flat();
}

type Circle = readonly [x: number, y: number, radius: number];

/** The outline of overlapping circles, seen from the centre. */
function circleUnion(circles: readonly Circle[]): number[] {
  return ANGLES.map((angle) => {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let farthest = 0;
    for (const [cx, cy, r] of circles) {
      const along = cx * dx + cy * dy;
      const reach = r * r - (cx * cx + cy * cy) + along * along;
      if (reach >= 0) farthest = Math.max(farthest, along + Math.sqrt(reach));
    }
    return farthest;
  });
}

function lobes(count: number, distance: number, radius: number, rotation: number): Circle[] {
  return Array.from({ length: count }, (_, k): Circle => {
    const angle = rotation + (k * TAU) / count;
    return [distance * Math.cos(angle), distance * Math.sin(angle), radius];
  });
}

/** Three bumps over a flat base. */
function cloud(): number[] {
  const base = 0.58;
  const radii = circleUnion([
    [-0.5, 0.2, 0.42],
    [-0.04, -0.14, 0.5],
    [0.5, 0.22, 0.4],
    [0, 0.2, 0.42],
  ]);
  return radii.map((r, i) => {
    const down = Math.sin(ANGLES[i] ?? 0);
    return down > 0 ? Math.min(r, base / down) : r;
  });
}

function star(points: number, inner: number): Point[] {
  return Array.from({ length: points * 2 }, (_, k): Point => {
    const angle = -Math.PI / 2 + (k * Math.PI) / points;
    const radius = k % 2 === 0 ? 1 : inner;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
}

function egg(): Point[] {
  return Array.from({ length: 160 }, (_, i): Point => {
    const t = (i / 160) * TAU;
    return [0.8 * Math.cos(t) * (1 + 0.16 * Math.sin(t)), Math.sin(t)];
  });
}

function shield(): Point[] {
  const right: Point[] = [
    [0, -0.9],
    ...arc(0.62, -0.7, 0.2, -Math.PI / 2, 0),
    ...cubicOutline(
      [
        [
          [0.82, 0.05],
          [0.82, 0.55],
          [0.4, 0.85],
          [0, 1],
        ],
      ],
      40,
    ),
  ];
  return [...right, ...right.toReversed().map(([x, y]): Point => [-x, y])];
}

/** Flat teeth around a round core, with a tooth at the top. */
function gear(teeth: number, core: number): number[] {
  return ANGLES.map((angle) => {
    const tooth = Math.min(1, Math.max(0, 0.5 + 1.6 * Math.cos(teeth * (angle + Math.PI / 2))));
    return core + (1 - core) * tooth;
  });
}

function ghost(): Point[] {
  return [
    ...arc(0, -0.16, 0.84, Math.PI, TAU, 36),
    ...arc(0.56, 0.7, 0.28, 0, Math.PI),
    ...arc(0, 0.7, 0.28, 0, Math.PI),
    ...arc(-0.56, 0.7, 0.28, 0, Math.PI),
  ];
}

function soften(radii: number[], passes: number): number[] {
  let out = radii;
  for (let p = 0; p < passes; p++) {
    out = out.map((r, i) => {
      const prev = out[(i - 1 + out.length) % out.length] ?? r;
      const next = out[(i + 1) % out.length] ?? r;
      return (prev + 2 * r + next) / 4;
    });
  }
  return out;
}

function bounds(radii: readonly number[]) {
  let extentX = 0;
  let top = 0;
  let bottom = 0;
  radii.forEach((r, i) => {
    const a = ANGLES[i] ?? 0;
    extentX = Math.max(extentX, Math.abs(r * Math.cos(a)));
    top = Math.max(top, -r * Math.sin(a));
    bottom = Math.max(bottom, r * Math.sin(a));
  });
  return { extentX, top, bottom };
}

function geometry(rawRadii: number[], eyeY: number): BodyGeometry {
  const raw = bounds(rawRadii);
  const scale = 1 / Math.max(raw.extentX, raw.top, raw.bottom);
  const radii = rawRadii.map((r) => r * scale);
  const box = bounds(radii);
  return {
    radii,
    extentX: box.extentX,
    extentY: Math.max(box.top, box.bottom),
    bottom: box.bottom,
    eyeY,
  };
}

function blobRadii(t: number): number[] {
  return ANGLES.map(
    (a) =>
      (1 +
        0.05 * Math.sin(3 * a + 0.8 * t + 1) +
        0.035 * Math.sin(5 * a - 1.1 * t + 2) +
        0.03 * Math.sin(2 * a + 0.6 * t + 4)) /
      1.1,
  );
}

function coreFace(profile: BodyGeometry, eyeScale?: number): BodyGeometry {
  return {
    ...profile,
    faceScale:
      eyeScale ?? (Math.min(...profile.radii) * 0.96) / Math.min(profile.extentX, profile.extentY),
    faceRadius: Math.min(...profile.radii) * 0.96,
  };
}

const profiles: Partial<Record<AvatarBody, BodyGeometry>> = {};
const buildProfile: Record<AvatarBody, () => BodyGeometry> = {
  circle: () =>
    geometry(
      ANGLES.map(() => 1),
      -0.04,
    ),
  squircle: () => geometry(superellipse(4.2), -0.04),
  pill: () => geometry(radialFromOutline(capsule(1, 0.7)), 0),
  blob: () => geometry(blobRadii(0), -0.03),
  drop: () => geometry(soften(radialFromOutline(teardrop()), 3), 0.24),
  hexagon: () => geometry(radialFromOutline(roundedPolygon(6, 1, 0.22, 0)), 0),
  prism: () => geometry(radialFromOutline(roundedPolygon(3, 1, 0.3, -Math.PI / 2)), 0.15),
  heart: () => coreFace(geometry(radialFromOutline(heart()), -0.04), 0.96),
  snowflake: () => coreFace(geometry(radialFromOutline(snowflake()), 0)),
  crystal: () =>
    coreFace(
      geometry(
        radialFromOutline([
          [0, -1],
          [0.65, -0.38],
          [0.68, 0.42],
          [0, 1],
          [-0.68, 0.42],
          [-0.65, -0.38],
        ]),
        0,
      ),
    ),
  cloud: () => geometry(soften(cloud(), 1), 0.04),
  star: () => coreFace(geometry(soften(radialFromOutline(star(5, 0.58)), 2), 0.04), 0.88),
  clover: () => coreFace(geometry(circleUnion(lobes(4, 0.55, 0.45, Math.PI / 4)), 0), 0.92),
  shield: () => geometry(soften(radialFromOutline(shield()), 1), -0.12),
  flower: () => coreFace(geometry(circleUnion(lobes(8, 0.66, 0.27, -Math.PI / 2)), 0), 0.92),
  egg: () => geometry(radialFromOutline(egg()), 0.1),
  diamond: () => coreFace(geometry(radialFromOutline(roundedPolygon(4, 1, 0.2, 0)), 0), 0.92),
  gear: () => coreFace(geometry(gear(8, 0.8), 0), 0.92),
  ghost: () => coreFace(geometry(radialFromOutline(ghost()), -0.12), 0.96),
  lumen: () => ({
    ...geometry(
      ANGLES.map(() => 1),
      -0.04,
    ),
    radii: ANGLES.map(() => LUMEN_FACE_SCALE),
    faceScale: LUMEN_FACE_SCALE,
  }),
};

export function bodyGeometry(body: AvatarBody): BodyGeometry {
  return (profiles[body] ??= buildProfile[body]());
}

export function bodyRadii(body: AvatarBody, t: number): readonly number[] {
  return body === "blob" ? blobRadii(t) : bodyGeometry(body).radii;
}

export function profileAngle(index: number): number {
  return ANGLES[index] ?? 0;
}
