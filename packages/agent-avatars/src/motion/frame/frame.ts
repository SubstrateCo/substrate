import type { EyeStyle, World } from "../../config/presets.ts";
import type { BodyGeometry } from "../../geometry/bodies.ts";
import {
  arcEyePath,
  chevronEyePath,
  EYE_DIMENSIONS,
  heartPath,
  openEyePath,
  spiralPath,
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
  frame: EyeFrame;
}

const EMPTY_EYE_FRAME: EyeFrame = { d: "", stroked: false, strokeWidth: 0, opacity: 0 };

function emptyCachedEye(): CachedEye {
  return {
    kind: "open",
    cx: Number.NaN,
    cy: 0,
    w: 0,
    h: 0,
    fullH: 0,
    round: 0,
    lidLeft: 0,
    lidRight: 0,
    spin: 0,
    faceScale: 0,
    core: 0,
    frame: EMPTY_EYE_FRAME,
  };
}

export type EyeFrameCache = [CachedEye, CachedEye];

export function createEyeFrameCache(): EyeFrameCache {
  return [emptyCachedEye(), emptyCachedEye()];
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

const PARTICLE_COUNT = 3;

function particleFrames(
  kind: ParticleKind | null,
  t: number,
  age: number,
  hx: number,
  hy: number,
): ParticleFrame[] {
  if (!kind) return EMPTY_PARTICLES;
  const fade = smoothstep(0, 0.35, age);
  switch (kind) {
    case "question":
      return [
        {
          kind,
          x: hx + BODY_RADIUS * 0.7,
          y: hy - BODY_RADIUS * 0.95 + Math.sin(t * 2) * 1.5,
          scale: 1,
          rotate: Math.sin(t * 1.5) * 12,
          opacity: fmt(fade),
        },
      ];
    case "exclaim": {
      const pop = Math.min(1, age * 5);
      return [
        {
          kind,
          x: hx + BODY_RADIUS * 0.72,
          y: hy - BODY_RADIUS * 0.92,
          scale: pop * (1 + Math.sin(pop * Math.PI) * 0.4),
          rotate: 10,
          opacity: fmt(fade),
        },
      ];
    }
    case "sweat": {
      const p = (t / 2.2) % 1;
      return [
        {
          kind,
          x: hx - BODY_RADIUS * 0.74,
          y: hy - BODY_RADIUS * 0.45 + p * 7,
          scale: 0.9,
          rotate: 0,
          opacity: fmt(Math.sin(p * Math.PI) * fade),
        },
      ];
    }
    case "z": {
      const frames: ParticleFrame[] = [];
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = (t / 3 + i / PARTICLE_COUNT) % 1;
        frames.push({
          kind,
          x: hx + BODY_RADIUS * 0.5 + p * 12 + Math.sin(p * 6) * 1.5,
          y: hy - BODY_RADIUS * 0.85 - p * 16,
          scale: 0.5 + 0.7 * p,
          rotate: -12,
          opacity: fmt(Math.sin(p * Math.PI) * 0.9 * fade),
        });
      }
      return frames;
    }
    case "heart": {
      const frames: ParticleFrame[] = [];
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = (t / 2.4 + i / PARTICLE_COUNT) % 1;
        const side = i % 2 === 0 ? 1 : -1;
        frames.push({
          kind,
          x: hx + side * BODY_RADIUS * 0.62 + Math.sin(p * 8 + i) * 2,
          y: hy - BODY_RADIUS * 0.55 - p * 20,
          scale: 0.6 + 0.5 * p,
          rotate: side * 12,
          opacity: fmt(Math.sin(p * Math.PI) * fade),
        });
      }
      return frames;
    }
    case "dots": {
      const frames: ParticleFrame[] = [];
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const pulse = Math.max(0, Math.sin(t * 3 - i * 0.8));
        frames.push({
          kind,
          x: hx + BODY_RADIUS * 0.62 + i * 5,
          y: hy - BODY_RADIUS * 0.78 - i * 6,
          scale: 0.55 + i * 0.25,
          rotate: 0,
          opacity: fmt((0.35 + 0.65 * pulse) * fade),
        });
      }
      return frames;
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
  const kind = input.eyeKind;
  const round = dims.round;
  const spin = kind === "spiral" ? input.eyeSpin : 0;
  const openKind = kind === "open";
  const fixedH = kind === "closed" || kind === "squeeze" || kind === "spiral";
  const roundKey = openKind ? round : 0;
  const eyes: [EyeFrame, EyeFrame] = [EMPTY_EYE_FRAME, EMPTY_EYE_FRAME];

  for (let slot = 0; slot < 2; slot++) {
    const left = slot === 0;
    const side = left ? -1 : 1;
    const lon = side * lon0 + lonShift;
    const cosLon = Math.cos(lon);
    const scale =
      pose.eyeScale *
      faceScale *
      (left ? pose.eyeScaleL * dims.scaleL : pose.eyeScaleR * dims.scaleR);
    const open = Math.max(0, pose.eyeOpen) * (left ? input.openL : input.openR);
    const w = dims.w * R * scale * Math.max(0, cosLon) ** 0.8;
    const fullH = dims.h * R * scale * clampedCosLat;
    const h = Math.max(fullH * open, 1.1 * faceScale);
    const lidLeft = clamp(left ? pose.lidOuter : pose.lidInner, 0, 0.9);
    const lidRight = clamp(left ? pose.lidInner : pose.lidOuter, 0, 0.9);
    let cx = ax * Math.sin(lon) * cosLat;
    let cy = eyeY;
    const opacity = fmt(smoothstep(0.05, 0.3, cosLon * cosLat) * input.eyeVisibility);
    const hKey = fixedH ? 0 : h;
    const lidLeftKey = openKind ? lidLeft : 0;
    const lidRightKey = openKind ? lidRight : 0;

    const cached = eyeCache?.[slot];
    if (cached && cached.cx === cx && cached.cy === cy) {
      const sameSize = cached.kind === kind && cached.w === w && cached.h === hKey;
      const sameLids = sameSize && cached.fullH === fullH && cached.round === roundKey;
      const sameLidSides =
        sameLids && cached.lidLeft === lidLeftKey && cached.lidRight === lidRightKey;
      const sameDetail = sameLidSides && cached.spin === spin && cached.faceScale === faceScale;
      if (sameDetail && cached.core === core) {
        if (cached.frame.opacity !== opacity) cached.frame = { ...cached.frame, opacity };
        eyes[slot] = cached.frame;
        continue;
      }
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
        d = chevronEyePath(cx, cy, w * 0.8, fullH * 0.62, left);
        stroked = true;
        strokeWidth = line;
        break;
      case "spiral":
        d = spiralPath(cx, cy, size * 0.5, spin * side);
        stroked = true;
        strokeWidth = line * 0.7;
        break;
      case "heart":
        d = heartPath(cx, cy, size * 1.25 * Math.min(1, h / fullH + 0.15));
        stroked = false;
        strokeWidth = 0;
        break;
      case "open":
        d = openEyePath(cx, cy, w, h, round, lidLeft, lidRight);
        stroked = false;
        strokeWidth = 0;
        break;
    }

    const frame: EyeFrame = { d, stroked, strokeWidth, opacity };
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
      cached.frame = frame;
    }
    eyes[slot] = frame;
  }

  return {
    body: input.body,
    transform,
    eyes,
    particles: particleFrames(input.particles, input.t, input.particleAge, pose.x, centerY),
  };
}
