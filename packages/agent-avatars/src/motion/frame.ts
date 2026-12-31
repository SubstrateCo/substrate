import type { EyeStyle, World } from "../config/presets.ts";
import { BODY_RADIUS, type BodyGeometry } from "../geometry/bodies.ts";
import {
  arcEyePath,
  chevronEyePath,
  EYE_DIMENSIONS,
  heartPath,
  openEyePath,
  spiralPath,
} from "../geometry/eyes.ts";
import { fmt } from "../geometry/path.ts";
import { clamp, smoothstep } from "./math.ts";
import type { EyeKind, ParticleKind, Pose } from "./pose.ts";

export const VIEW_BOX = "-50 -50 100 100";
const CENTER_Y = 1;
const transformValue = (value: number) => Math.round(value * 10000) / 10000;

export interface EyeFrame {
  d: string;
  stroked: boolean;
  strokeWidth: number;
  opacity: number;
}

interface ParticleFrame {
  kind: ParticleKind;
  transform: string;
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

export type EyeFrameCache = ({ key: string; frame: EyeFrame } | undefined)[];

export const createEyeFrameCache = (): EyeFrameCache => [];

const EMPTY_PARTICLES: ParticleFrame[] = [];
Object.freeze(EMPTY_PARTICLES);

function eyeReach(kind: EyeKind, w: number, h: number, fullH: number, size: number, line: number) {
  const stroke = line / 2;
  switch (kind) {
    case "open":
      return Math.hypot(w / 2, h / 2);
    case "closed":
      return Math.hypot(w * 0.55, fullH * 0.37) + stroke;
    case "happy":
      return Math.hypot(w * 0.575, size * 0.42 * Math.min(1, h / fullH + 0.2)) + stroke;
    case "squeeze":
      return Math.hypot(w * 0.4, fullH * 0.31) + stroke;
    case "spiral":
      return size * 0.5 + stroke * 0.7;
    case "heart":
      return size * 1.25 * Math.min(1, h / fullH + 0.15) * Math.SQRT1_2;
  }
}

function particleFrames(
  kind: ParticleKind | null,
  t: number,
  age: number,
  hx: number,
  hy: number,
): ParticleFrame[] {
  if (!kind) return EMPTY_PARTICLES;
  const R = BODY_RADIUS;
  const fade = smoothstep(0, 0.35, age);
  const at = (x: number, y: number, s: number, r: number, o: number): ParticleFrame => ({
    kind,
    transform: `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${r.toFixed(1)}) scale(${s.toFixed(2)})`,
    opacity: fmt(o * fade),
  });
  if (kind === "question")
    return [at(hx + R * 0.7, hy - R * 0.95 + Math.sin(t * 2) * 1.5, 1, Math.sin(t * 1.5) * 12, 1)];
  if (kind === "exclaim") {
    const pop = Math.min(1, age * 5);
    return [at(hx + R * 0.72, hy - R * 0.92, pop * (1 + Math.sin(pop * Math.PI) * 0.4), 10, 1)];
  }
  if (kind === "sweat") {
    const p = (t / 2.2) % 1;
    return [at(hx - R * 0.74, hy - R * 0.45 + p * 7, 0.9, 0, Math.sin(p * Math.PI))];
  }
  return Array.from({ length: 3 }, (_, i) => {
    if (kind === "dots") {
      const pulse = Math.max(0, Math.sin(t * 3 - i * 0.8));
      return at(
        hx + R * 0.62 + i * 5,
        hy - R * 0.78 - i * 6,
        0.55 + i * 0.25,
        0,
        0.35 + 0.65 * pulse,
      );
    }
    if (kind === "z") {
      const p = (t / 3 + i / 3) % 1;
      return at(
        hx + R * 0.5 + p * 12 + Math.sin(p * 6) * 1.5,
        hy - R * 0.85 - p * 16,
        0.5 + 0.7 * p,
        -12,
        Math.sin(p * Math.PI) * 0.9,
      );
    }
    const p = (t / 2.4 + i / 3) % 1;
    const side = i % 2 === 0 ? 1 : -1;
    return at(
      hx + side * R * 0.62 + Math.sin(p * 8 + i) * 2,
      hy - R * 0.55 - p * 20,
      0.6 + 0.5 * p,
      side * 12,
      Math.sin(p * Math.PI),
    );
  });
}

export function buildFrame(input: FrameInput, eyeCache?: EyeFrameCache): Frame {
  const { pose, geometry, eyeKind: kind } = input;
  const R = BODY_RADIUS;
  const baseY = input.world === "space" ? CENTER_Y : CENTER_Y + (1 - geometry.bottom) * R * 0.5;
  const floor = fmt(input.world === "space" ? 0 : geometry.bottom * R);
  const depth = Math.max(0.2, 1 + pose.z);
  const sx = transformValue(pose.squashX * pose.scale * depth);
  const sy = transformValue(pose.squashY * pose.scale * depth);
  const centerY = baseY - pose.hop;
  const transform = `translate(${fmt(pose.x)} ${fmt(centerY)}) rotate(${fmt((pose.roll * 180) / Math.PI)}) translate(0 ${floor}) scale(${sx} ${sy}) translate(0 ${-floor})`;

  const faceScale = geometry.faceScale ?? 1;
  const ax = R * geometry.extentX * 0.96 * faceScale;
  const ay = R * geometry.extentY * 0.96 * faceScale;
  const dims = EYE_DIMENSIONS[input.eyes];
  const lon0 = Math.asin(clamp(dims.spread, -0.95, 0.95));
  const lat0 = Math.asin(clamp(geometry.eyeY / geometry.extentY, -0.9, 0.9));
  const lonShift = pose.gazeX * 0.34 + pose.yaw;
  const latShift = pose.gazeY * 0.3 + pose.pitch;
  const cosLat = Math.cos(lat0 + latShift);
  const clampedCosLat = Math.max(0, cosLat);
  const eyeY = ay * Math.sin(lat0 + latShift) - input.eyeLift;
  const core =
    faceScale < 1
      ? R * (geometry.faceRadius ?? Math.min(geometry.extentX, geometry.extentY) * faceScale) - 0.03
      : 0;
  const spin = kind === "spiral" ? input.eyeSpin : 0;
  const fixedH = kind === "closed" || kind === "squeeze" || kind === "spiral";
  const stroked = kind !== "open" && kind !== "heart";

  const buildEye = (slot: number): EyeFrame => {
    const left = slot === 0;
    const side = left ? -1 : 1;
    const lon = side * lon0 + lonShift;
    const cosLon = Math.cos(lon);
    const scale =
      pose.eyeScale *
      faceScale *
      (left ? pose.eyeScaleL * dims.scaleL : pose.eyeScaleR * dims.scaleR);
    const w = dims.w * R * scale * Math.max(0, cosLon) ** 0.8;
    const fullH = dims.h * R * scale * clampedCosLat;
    const h = Math.max(
      fullH * Math.max(0, pose.eyeOpen) * (left ? input.openL : input.openR),
      1.1 * faceScale,
    );
    const lidLeft = clamp(left ? pose.lidOuter : pose.lidInner, 0, 0.9);
    const lidRight = clamp(left ? pose.lidInner : pose.lidOuter, 0, 0.9);
    let cx = ax * Math.sin(lon) * cosLat;
    let cy = eyeY;
    const opacity = fmt(smoothstep(0.05, 0.3, cosLon * cosLat) * input.eyeVisibility);
    const key = eyeCache
      ? `${kind}|${cx}|${cy}|${w}|${fixedH ? 0 : h}|${fullH}|${kind === "open" ? `${dims.round}|${lidLeft}|${lidRight}` : ""}|${spin}|${faceScale}|${core}`
      : "";
    if (eyeCache) {
      const cached = eyeCache[slot];
      if (cached?.key === key) {
        return cached.frame.opacity === opacity
          ? cached.frame
          : (cached.frame = { ...cached.frame, opacity });
      }
    }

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

    const eyePath = () => {
      switch (kind) {
        case "closed":
          return arcEyePath(cx, cy + fullH * 0.15, w * 1.1, -fullH * 0.22);
        case "happy":
          return arcEyePath(cx, cy, w * 1.15, size * 0.42 * Math.min(1, h / fullH + 0.2));
        case "squeeze":
          return chevronEyePath(cx, cy, w * 0.8, fullH * 0.62, left);
        case "spiral":
          return spiralPath(cx, cy, size * 0.5, spin * side);
        case "heart":
          return heartPath(cx, cy, size * 1.25 * Math.min(1, h / fullH + 0.15));
        case "open":
          return openEyePath(cx, cy, w, h, dims.round, lidLeft, lidRight);
      }
    };

    let strokeWidth = stroked ? line : 0;
    if (kind === "spiral") strokeWidth = line * 0.7;
    const frame: EyeFrame = { d: eyePath(), stroked, strokeWidth, opacity };
    if (eyeCache) eyeCache[slot] = { key, frame };
    return frame;
  };

  return {
    body: input.body,
    transform,
    eyes: [buildEye(0), buildEye(1)],
    particles: particleFrames(input.particles, input.t, input.particleAge, pose.x, centerY),
  };
}
