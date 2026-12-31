import type { Gesture } from "../../config/presets.ts";
import {
  arch,
  bump,
  clamp01,
  easeInOutCubic,
  easeInOutSine,
  smoothstep,
  TAU,
  window,
  wobble,
} from "../math.ts";
import type { PoseDelta } from "../pose.ts";

export type Motion =
  | Gesture
  | "poke"
  | "wake"
  | "settle"
  | "slump"
  | "spinBounce"
  | "spinDizzy"
  | "lookAround"
  | "turnAround";

export interface MotionParams {
  x: number;
  y: number;
}

export interface MotionSpec {
  duration: number;
  delta(p: number, params: MotionParams): PoseDelta;
}

export function pokeRecoil(
  p: number,
  { x, y }: MotionParams,
  { yaw = 0.45, pitch = 0.35, squeeze = 0.4 } = {},
): PoseDelta {
  const decay = (1 - p) ** 2;
  return {
    yaw: x * yaw * decay,
    pitch: y * pitch * decay,
    eyeKind: p < squeeze ? "squeeze" : undefined,
  };
}

export function settleBlink(p: number, center = 0.3, width = 0.11): PoseDelta {
  const open = 1 - 0.95 * bump(p, center, width);
  return { openL: open, openR: open };
}

export const wakeEyes = (p: number): PoseDelta => ({
  eyeScale: 0.3 * (1 - p),
  eyeOpen: 0.2 * (1 - p),
});

const spec = (duration: number, delta: MotionSpec["delta"]): MotionSpec => ({ duration, delta });

const BOUNCES: readonly [height: number, seconds: number][] = [
  [16, 0.5],
  [9, 0.38],
  [4.5, 0.27],
  [2, 0.18],
];
const BOUNCE_SECONDS = BOUNCES.reduce((sum, [, s]) => sum + s, 0);

function bounceAt(seconds: number, scale = 1): PoseDelta {
  let t = seconds;
  for (const [height, length] of BOUNCES) {
    if (t < length) {
      const phase = t / length;
      const squash = ((bump(phase, 0, 0.12) + bump(phase, 1, 0.12)) * 0.12 * height) / 16;
      return {
        hop: 4 * height * scale * phase * (1 - phase),
        squashY: -squash * scale,
        squashX: squash * 0.8 * scale,
      };
    }
    t -= length;
  }
  return {};
}

function turn(p: number, axis: "yaw" | "pitch", hop = 4): PoseDelta {
  const windUp = 0.35;
  const angle =
    p < 0.15
      ? -Math.sin(((p / 0.15) * Math.PI) / 2) * windUp
      : easeInOutCubic((p - 0.15) / 0.85) * (TAU + windUp) - windUp;
  const lift = Math.sin(p * Math.PI);
  return { [axis]: angle, hop: lift * hop, squashY: lift * 0.04 };
}

function jump(p: number): PoseDelta {
  if (p < 0.18) {
    const s = Math.sin(((p / 0.18) * Math.PI) / 2);
    return { squashY: -0.18 * s, squashX: 0.12 * s };
  }
  if (p < 0.7) {
    const phase = (p - 0.18) / 0.52;
    const air = Math.sin(phase * Math.PI);
    const release = smoothstep(0, 0.18, phase);
    const squash =
      -0.18 * (1 - release) + 0.1 * (1 - air) * release * (1 - smoothstep(0.82, 1, phase));
    return { hop: air * 16, squashY: squash, squashX: -squash * (2 / 3), gazeY: -0.3 * air };
  }
  const land = arch(p, 0.7, 0.85);
  return land ? { squashY: -0.16 * land, squashX: 0.12 * land } : {};
}

export const MOTIONS: Record<Motion, MotionSpec> = {
  nod: spec(0.9, (p) => {
    const wave = wobble(p, 2);
    return { pitch: wave * 0.3, gazeY: wave * 0.2 };
  }),
  shake: spec(1, (p) => {
    const wave = wobble(p, 2.5);
    return { yaw: wave * 0.5, gazeX: wave * 0.3 };
  }),
  wink: spec(0.9, (p) => {
    const shut = window(p, 0.1, 0.3, 0.65, 0.85);
    return { openR: 1 - shut * 0.95, roll: -0.1 * shut, squashY: 0.03 * shut };
  }),
  jump: spec(1, jump),
  wiggle: spec(1, (p) => {
    const squish = 0.05 * wobble(p, 6);
    return { roll: 0.22 * wobble(p, 3), squashX: squish, squashY: -squish };
  }),
  peek: spec(1.8, (p) => {
    const e = window(p, 0, 0.25, 0.75, 1);
    return { x: -12 * e, roll: -0.3 * e, yaw: -0.5 * e, gazeX: -0.7 * e, hop: -4 * e };
  }),
  spin: spec(1.1, (p) => turn(p, "yaw")),
  flip: spec(1.1, (p) => turn(p, "pitch", 9)),
  bounce: spec(BOUNCE_SECONDS, (p) => bounceAt(p * BOUNCE_SECONDS)),
  swoop: spec(2.4, (p) => {
    const near = bump(p, 0.3, 0.13);
    const far = bump(p, 0.66, 0.13);
    return {
      z: 0.5 * near - 0.3 * far,
      hop: 6 * near - 2 * far,
      x: 5 * near - 6 * far,
      yaw: 0.45 * near - 0.5 * far,
      pitch: -0.15 * near,
      roll: -0.25 * wobble(p, 1),
      eyeScale: 0.12 * near,
    };
  }),
  orbit: spec(3.2, (p) => {
    const a = easeInOutSine(p) * TAU;
    const sin = Math.sin(a);
    return { x: 13 * sin, z: 0.18 * (Math.cos(a) - 1), yaw: a, hop: 3 * sin, roll: -0.2 * sin };
  }),
  spinBounce: spec(1.6, (p) => {
    const t = p * 1.6;
    return t < 0.7
      ? { yaw: easeInOutCubic(t / 0.7) * TAU, hop: Math.sin((t / 0.7) * Math.PI) * 3 }
      : bounceAt(t - 0.7, 0.6);
  }),
  spinDizzy: spec(2.2, (p) => {
    const t = p * 2.2;
    if (t < 0.95) return { yaw: 3 * TAU * (t / 0.95) ** 2 };
    const s = t - 0.95;
    const env = (1 - s / 1.25) ** 1.3;
    return {
      roll: 0.3 * Math.sin(10 * s) * env,
      x: 4 * Math.cos(10 * s) * env,
      hop: 1.2 * Math.sin(20 * s) * env,
      openL: 0.55 + 0.15 * Math.sin(21 * s),
      openR: 0.55 + 0.15 * Math.sin(21 * s + 1),
    };
  }),
  settle: spec(0.5, (p) => {
    const dip = arch(p, 0, 0.45);
    const pop = arch(p, 0.45, 1) * (1 - p);
    return {
      squashY: -0.07 * dip + 0.06 * pop,
      squashX: 0.05 * dip - 0.03 * pop,
      hop: 2.5 * pop,
      ...settleBlink(p),
    };
  }),
  slump: spec(0.9, (p) => {
    const sag = Math.sin(p * Math.PI);
    return { squashY: -0.12 * sag * (1 - p), squashX: 0.08 * sag * (1 - p), roll: 0.08 * sag };
  }),
  turnAround: spec(1.3, (p) => ({
    yaw: Math.PI * (easeInOutCubic(clamp01(p / 0.4)) + easeInOutCubic(clamp01((p - 0.65) / 0.35))),
    hop: Math.sin(p * Math.PI) * 3,
  })),
  lookAround: spec(2.4, (p) => {
    const look = Math.sin(p * TAU) * Math.sin(p * Math.PI);
    return { yaw: 0.6 * look, gazeX: 0.8 * look, roll: -0.05 * look };
  }),
  poke: spec(0.7, (p, params) => {
    const jelly = Math.cos(p * TAU * 2.5) * (1 - p) ** 2;
    return { squashY: -0.16 * jelly, squashX: 0.11 * jelly, ...pokeRecoil(p, params) };
  }),
  wake: spec(0.8, (p) => {
    const up = arch(p, 0, 0.5);
    return { hop: up * 7, ...wakeEyes(p), squashY: up * 0.06 };
  }),
};
