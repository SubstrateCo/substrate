import type { EyeStyle, World } from "../../config/presets.ts";
import type { BodyGeometry } from "../../geometry/bodies.ts";
import {
  arcEyePath,
  chevronEyePath,
  EYE_DIMENSIONS,
  heartPath,
  openEyePath,
  spiralPath,
  type EyeDimensions,
} from "../../geometry/eyes.ts";
import { fmt } from "../../geometry/path.ts";
import { clamp, smoothstep } from "../math.ts";
import type { EyeKind, ParticleKind, Pose } from "../pose.ts";

export const VIEW_BOX = "-50 -50 100 100";
export const BODY_RADIUS = 33;
const CENTER_Y = 1;
const transformValue = (value: number) => Math.round(value * 10000) / 10000;

export interface EyeFrame {
  d: string;
  stroked: boolean;
  strokeWidth: number;
  opacity: number;
}

export interface ParticleFrame {
  kind: ParticleKind;
  x: number;
  y: number;
  scale: number;
  rotate: number;
  opacity: number;
}

export interface Frame {
  body: string;
  transform: string;
  eyes: [EyeFrame, EyeFrame];
  particles: ParticleFrame[];
}

export interface FrameInput {
  body: string;
  geometry: BodyGeometry;
  eyes: EyeStyle;
  world: World;
  pose: Pose;
  eyeKind: EyeKind;
  eyeVisibility: number;
  eyeSpin: number;
  openL: number;
  openR: number;
  eyeLift: number;
  particles: ParticleKind | null;
  particleAge: number;
  t: number;
}

interface CachedEye {
  kind: EyeKind;
  cx: number;
  cy: number;
  w: number;
  h: number;
  fullH: number;
  round: number;
  lidLeft: number;
  lidRight: number;
  spin: number;
  faceScale: number;
  core: number;
  opacity: number;
  frame: EyeFrame;
}

export type EyeFrameCache = [CachedEye | null, CachedEye | null];

export function createEyeFrameCache(): EyeFrameCache {
  return [null, null];
}

const EMPTY_PARTICLES: ParticleFrame[] = [];
Object.freeze(EMPTY_PARTICLES);

const lon0Cache: Partial<Record<EyeStyle, number>> = {};
const lat0Cache = new WeakMap<BodyGeometry, number>();

function eyeLon0(eyes: EyeStyle, spread: number): number {
  let lon0 = lon0Cache[eyes];
  if (lon0 === undefined) {
    lon0 = Math.asin(clamp(spread, -0.95, 0.95));
    lon0Cache[eyes] = lon0;
  }
  return lon0;
}

function bodyLat0(geometry: BodyGeometry): number {
  let lat0 = lat0Cache.get(geometry);
  if (lat0 === undefined) {
    lat0 = Math.asin(clamp(geometry.eyeY / geometry.extentY, -0.9, 0.9));
    lat0Cache.set(geometry, lat0);
  }
  return lat0;
}

function eyeReach(
  kind: EyeKind,
  w: number,
  h: number,
  fullH: number,
  size: number,
  line: number,
): number {
  const stroke = line / 2;
  switch (kind) {
    case "open":
      return Math.hypot(w / 2, h / 2);
    case "closed":
      return Math.hypot(w * 0.55, fullH * 0.37) + stroke;
    case "happy": {
      const bulge = size * 0.42 * Math.min(1, h / fullH + 0.2);
      return Math.hypot(w * 0.575, bulge) + stroke;
    }
    case "squeeze":
      return Math.hypot(w * 0.4, fullH * 0.31) + stroke;
    case "spiral":
      return size * 0.5 + stroke * 0.7;
    case "heart":
      return size * 1.25 * Math.min(1, h / fullH + 0.15) * Math.SQRT1_2;
  }
}

function eyeMatchesCache(
  cached: CachedEye,
  kind: EyeKind,
  cx: number,
  cy: number,
  w: number,
  h: number,
  fullH: number,
  round: number,
  lidLeft: number,
  lidRight: number,
  spin: number,
  faceScale: number,
  core: number,
): boolean {
  if (cached.kind !== kind || cached.cx !== cx || cached.cy !== cy) return false;
  if (cached.w !== w || cached.h !== h || cached.fullH !== fullH) return false;
  if (cached.round !== round || cached.lidLeft !== lidLeft || cached.lidRight !== lidRight)
    return false;
  return cached.spin === spin && cached.faceScale === faceScale && cached.core === core;
}

function buildEye(
  side: -1 | 1,
  input: FrameInput,
  dims: EyeDimensions,
  faceScale: number,
  ax: number,
  eyeY: number,
  lon0: number,
  lonShift: number,
  cosLat: number,
  clampedCosLat: number,
  core: number,
  eyeCache: EyeFrameCache | undefined,
): EyeFrame {
  const { pose } = input;
  const lon = side * lon0 + lonShift;
  const cosLon = Math.cos(lon);
  const scale =
    pose.eyeScale *
    faceScale *
    (side < 0 ? pose.eyeScaleL * dims.scaleL : pose.eyeScaleR * dims.scaleR);
  const open = Math.max(0, pose.eyeOpen) * (side < 0 ? input.openL : input.openR);
  const w = dims.w * BODY_RADIUS * scale * Math.max(0, cosLon) ** 0.8;
  const fullH = dims.h * BODY_RADIUS * scale * clampedCosLat;
  const h = Math.max(fullH * open, 1.1 * faceScale);
  const kind = input.eyeKind;
  const round = dims.round;
  const lidLeft = clamp(side < 0 ? pose.lidOuter : pose.lidInner, 0, 0.9);
  const lidRight = clamp(side < 0 ? pose.lidInner : pose.lidOuter, 0, 0.9);
  const spin = kind === "spiral" ? input.eyeSpin : 0;
  let cx = ax * Math.sin(lon) * cosLat;
  let cy = eyeY;
  const opacity = fmt(smoothstep(0.05, 0.3, cosLon * cosLat) * input.eyeVisibility);

  const hKey = kind === "closed" || kind === "squeeze" || kind === "spiral" ? 0 : h;
  const roundKey = kind === "open" ? round : 0;
  const lidLeftKey = kind === "open" ? lidLeft : 0;
  const lidRightKey = kind === "open" ? lidRight : 0;

  const slot = side < 0 ? 0 : 1;
  const cached = eyeCache?.[slot];
  if (
    cached &&
    eyeMatchesCache(
      cached,
      kind,
      cx,
      cy,
      w,
      hKey,
      fullH,
      roundKey,
      lidLeftKey,
      lidRightKey,
      spin,
      faceScale,
      core,
    )
  ) {
    if (cached.opacity === opacity) return cached.frame;
    const frame: EyeFrame = {
      d: cached.frame.d,
      stroked: cached.frame.stroked,
      strokeWidth: cached.frame.strokeWidth,
      opacity,
    };
    cached.opacity = opacity;
    cached.frame = frame;
    return frame;
  }

  const rawCx = cx;
  const rawCy = cy;
  const line = Math.max(1.8 * faceScale, w * 0.34);
  const size = Math.max(w, fullH);
  if (faceScale < 1) {
    // Keep the complete path and its stroke inside the smaller face-bearing core.
    const available = Math.max(0, core - eyeReach(kind, w, h, fullH, size, line));
    const distance = Math.hypot(cx, cy);
    if (distance > available) {
      cx *= available / distance;
      cy *= available / distance;
    }
  }

  let d: string;
  let stroked: boolean;
  let strokeWidth: number;
  switch (kind) {
    case "closed":
      d = arcEyePath(cx, cy + fullH * 0.15, w * 1.1, -fullH * 0.22);
      stroked = true;
      strokeWidth = line;
      break;
    case "happy":
      d = arcEyePath(cx, cy, w * 1.15, size * 0.42 * Math.min(1, h / fullH + 0.2));
      stroked = true;
      strokeWidth = line;
      break;
    case "squeeze":
      d = chevronEyePath(cx, cy, w * 0.8, fullH * 0.62, side < 0);
      stroked = true;
      strokeWidth = line;
      break;
    case "spiral":
      d = spiralPath(cx, cy, size * 0.5, spin * side);
      stroked = true;
      strokeWidth = line * 0.7;
      break;
    case "heart": {
      const heart = size * 1.25 * Math.min(1, h / fullH + 0.15);
      d = heartPath(cx, cy, heart);
      stroked = false;
      strokeWidth = 0;
      break;
    }
    case "open":
      d = openEyePath(cx, cy, w, h, round, lidLeft, lidRight);
      stroked = false;
      strokeWidth = 0;
      break;
  }

  const frame: EyeFrame = { d, stroked, strokeWidth, opacity };
  if (eyeCache) {
    if (cached) {
      cached.kind = kind;
      cached.cx = rawCx;
      cached.cy = rawCy;
      cached.w = w;
      cached.h = hKey;
      cached.fullH = fullH;
      cached.round = roundKey;
      cached.lidLeft = lidLeftKey;
      cached.lidRight = lidRightKey;
      cached.spin = spin;
      cached.faceScale = faceScale;
      cached.core = core;
      cached.opacity = opacity;
      cached.frame = frame;
    } else {
      eyeCache[slot] = {
        kind,
        cx: rawCx,
        cy: rawCy,
        w,
        h: hKey,
        fullH,
        round: roundKey,
        lidLeft: lidLeftKey,
        lidRight: lidRightKey,
        spin,
        faceScale,
        core,
        opacity,
        frame,
      };
    }
  }
  return frame;
}

const PARTICLE_COUNT = 3;

function particleFrames(
  kind: ParticleKind | null,
  t: number,
  age: number,
  headX: number,
  headY: number,
): ParticleFrame[] {
  if (!kind) return EMPTY_PARTICLES;
  const fade = smoothstep(0, 0.35, age);
  const R = BODY_RADIUS;
  const frames: ParticleFrame[] = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const frame = particle(kind, i, t, age, headX, headY, R, fade);
    if (frame) frames.push(frame);
  }
  return frames;
}

function particle(
  kind: ParticleKind,
  i: number,
  t: number,
  age: number,
  hx: number,
  hy: number,
  R: number,
  fade: number,
): ParticleFrame | null {
  switch (kind) {
    case "z": {
      const p = (t / 3 + i / PARTICLE_COUNT) % 1;
      return {
        kind,
        x: hx + R * 0.5 + p * 12 + Math.sin(p * 6) * 1.5,
        y: hy - R * 0.85 - p * 16,
        scale: 0.5 + 0.7 * p,
        rotate: -12,
        opacity: fmt(Math.sin(p * Math.PI) * 0.9 * fade),
      };
    }
    case "heart": {
      const p = (t / 2.4 + i / PARTICLE_COUNT) % 1;
      const side = i % 2 === 0 ? 1 : -1;
      return {
        kind,
        x: hx + side * R * 0.62 + Math.sin(p * 8 + i) * 2,
        y: hy - R * 0.55 - p * 20,
        scale: 0.6 + 0.5 * p,
        rotate: side * 12,
        opacity: fmt(Math.sin(p * Math.PI) * fade),
      };
    }
    case "dots": {
      const pulse = Math.max(0, Math.sin(t * 3 - i * 0.8));
      return {
        kind,
        x: hx + R * 0.62 + i * 5,
        y: hy - R * 0.78 - i * 6,
        scale: 0.55 + i * 0.25,
        rotate: 0,
        opacity: fmt((0.35 + 0.65 * pulse) * fade),
      };
    }
    case "question":
      if (i > 0) return null;
      return {
        kind,
        x: hx + R * 0.7,
        y: hy - R * 0.95 + Math.sin(t * 2) * 1.5,
        scale: 1,
        rotate: Math.sin(t * 1.5) * 12,
        opacity: fmt(fade),
      };
    case "exclaim": {
      if (i > 0) return null;
      const pop = Math.min(1, age * 5);
      return {
        kind,
        x: hx + R * 0.72,
        y: hy - R * 0.92,
        scale: pop * (1 + Math.sin(pop * Math.PI) * 0.4),
        rotate: 10,
        opacity: fmt(fade),
      };
    }
    case "sweat": {
      if (i > 0) return null;
      const p = (t / 2.2) % 1;
      return {
        kind,
        x: hx - R * 0.74,
        y: hy - R * 0.45 + p * 7,
        scale: 0.9,
        rotate: 0,
        opacity: fmt(Math.sin(p * Math.PI) * fade),
      };
    }
  }
}

export function buildFrame(input: FrameInput, eyeCache?: EyeFrameCache): Frame {
  const { pose, geometry } = input;
  const R = BODY_RADIUS;
  const bottom = geometry.bottom * R;
  const baseY = input.world === "space" ? CENTER_Y : CENTER_Y + (1 - geometry.bottom) * R * 0.5;
  const pivot = input.world === "space" ? 0 : bottom;
  const depth = Math.max(0.2, 1 + pose.z);
  const sx = transformValue(pose.squashX * pose.scale * depth);
  const sy = transformValue(pose.squashY * pose.scale * depth);
  const roll = pose.roll;
  const centerY = baseY - pose.hop;
  const tx = fmt(pose.x);
  const ty = fmt(centerY);
  const degrees = fmt((roll * 180) / Math.PI);
  const floor = fmt(pivot);
  const transform = `translate(${tx} ${ty}) rotate(${degrees}) translate(0 ${floor}) scale(${sx} ${sy}) translate(0 ${-floor})`;

  const faceScale = geometry.faceScale ?? 1;
  const ax = R * geometry.extentX * 0.96 * faceScale;
  const ay = R * geometry.extentY * 0.96 * faceScale;
  const dims = EYE_DIMENSIONS[input.eyes];
  const lon0 = eyeLon0(input.eyes, dims.spread);
  const lat0 = bodyLat0(geometry);
  const lonShift = pose.gazeX * 0.34 + pose.yaw;
  const latShift = pose.gazeY * 0.3 + pose.pitch;
  const cosLat = Math.cos(lat0 + latShift);
  const clampedCosLat = Math.max(0, cosLat);
  const eyeY = ay * Math.sin(lat0 + latShift) - input.eyeLift;
  const core =
    faceScale < 1
      ? R * (geometry.faceRadius ?? Math.min(geometry.extentX, geometry.extentY) * faceScale) - 0.03
      : 0;

  return {
    body: input.body,
    transform,
    eyes: [
      buildEye(-1, input, dims, faceScale, ax, eyeY, lon0, lonShift, cosLat, clampedCosLat, core, eyeCache),
      buildEye(1, input, dims, faceScale, ax, eyeY, lon0, lonShift, cosLat, clampedCosLat, core, eyeCache),
    ],
    particles: particleFrames(input.particles, input.t, input.particleAge, pose.x, centerY),
  };
}
