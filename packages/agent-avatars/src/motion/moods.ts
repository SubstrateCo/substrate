import type { AmbientLevel, Mood } from "../config/presets.ts";
import { arch, bump, clamp01, TAU } from "./math.ts";
import type { Noise } from "./noise.ts";
import type { MoodPose } from "./pose.ts";

/** Cycle period of the lively `happy` hop, in seconds. */
export const HAPPY_PERIOD = 0.95;

/** Lively `happy` hop cycle: normalized `phase`, `air` and `land` arches, and alternating `side`. */
export function happyCycle(t: number) {
  const phase = (t % HAPPY_PERIOD) / HAPPY_PERIOD;
  return {
    phase,
    air: arch(phase, 0, 0.55),
    land: arch(phase, 0.55, 0.75),
    side: Math.floor(t / HAPPY_PERIOD) % 2 === 0 ? 1 : -1,
  };
}

/** Double-pulse heartbeat shared by the `love` mood and body responses (period 1.1 s). */
export function loveBeat(t: number): number {
  const p = (t % 1.1) / 1.1;
  return bump(p, 0.08, 0.06) + 0.6 * bump(p, 0.28, 0.06);
}

/** Initial startle pulse shared by the `surprised` mood (0.45 s half-sine). */
export const surprisedPulse = (t: number) => arch(t, 0, 0.45);

/** Extracts the 0..1 head-droop progress from a shared `drowsy` mood pose. */
export const drowsyDroop = (shared: Partial<MoodPose>) =>
  clamp01(((shared.pitch ?? 0.05) - 0.05) / 0.22);

const deadzone = (value: number, zone: number) => (Math.abs(value) < zone ? 0 : value);
const sway = (t: number, period: number, sharpness = 3) =>
  Math.tanh(sharpness * Math.sin((t * TAU) / period));
const quietOnset = (t: number) => 2 * arch(t, 0, 0.8);

const READING_RETURN: Partial<MoodPose> = { gazeX: -0.6, gazeY: -0.25, pitch: 0.1, yaw: -0.07 };
const ASLEEP: Partial<MoodPose> = {
  eyeKind: "closed",
  gazeY: 0.3,
  pitch: 0.14,
  roll: 0.07,
  hop: -1.5,
  blinks: false,
  particles: "z",
};

type MoodTarget = (t: number, noise: Noise, ambient?: AmbientLevel) => Partial<MoodPose>;

export const MOOD_TARGETS: Record<Mood, MoodTarget> = {
  waiting(t, noise) {
    const gazeX = deadzone(noise.step(1, t, 2.6), 0.35) * 0.75;
    const gazeY = deadzone(noise.step(2, t, 3.3), 0.5) * 0.45;
    return {
      gazeX,
      gazeY,
      yaw: gazeX * 0.3 + noise.smooth(3, t * 0.3) * 0.05,
      pitch: gazeY * 0.2,
      roll: noise.smooth(4, t * 0.25) * 0.05,
      attentive: true,
    };
  },
  listening: (t, noise) => ({
    gazeX: noise.smooth(1, t * 0.4) * 0.2,
    gazeY: 0.5,
    pitch: 0.2,
    yaw: noise.smooth(2, t * 0.3) * 0.08,
    eyeScale: 1.08,
    scale: 1.02,
    attentive: true,
  }),
  thinking(t) {
    const side = sway(t, 5.5);
    return {
      gazeX: 0.5 * side,
      gazeY: -0.65,
      yaw: 0.22 * side,
      pitch: -0.16,
      roll: Math.sin(t * 1.1) * 0.1 - side * 0.04,
      eyeOpen: 0.86,
      particles: "dots",
    };
  },
  working(t, noise, ambient = "lively") {
    if (ambient !== "lively") {
      const gazeX = 0.1 + noise.step(20, t, 3.8) * 0.12;
      return {
        gazeX,
        gazeY: 0.25 + noise.step(21, t, 4.7) * 0.05,
        yaw: gazeX * 0.1,
        pitch: 0.08,
        eyeOpen: 0.9,
      };
    }
    const cos = Math.cos(t * 4.2);
    const sin = Math.sin(t * 4.2);
    return {
      gazeX: cos * 0.55,
      gazeY: sin * 0.45,
      yaw: cos * 0.12,
      pitch: sin * 0.08,
      hop: Math.abs(Math.sin((t * TAU) / 1.6)) * 1.2,
      eyeOpen: 0.9,
    };
  },
  searching(t, noise) {
    const side = sway(t, 2.4, 2.5);
    return {
      gazeX: side * 0.85,
      gazeY: 0.05 + noise.smooth(1, t * 0.5) * 0.15,
      yaw: side * 0.55,
      roll: -side * 0.04,
      eyeScale: 1.06,
    };
  },
  reading(t) {
    const cycle = t % 6.6;
    if (cycle >= 6) return READING_RETURN;
    const index = Math.floor(cycle / 1.5);
    const progress = (cycle - index * 1.5) / 1.5;
    const gazeX = -0.6 + 1.2 * Math.min(1, Math.floor(progress * 5) / 4);
    const gazeY = -0.25 + index * 0.22;
    return { gazeX, gazeY, pitch: 0.12 + gazeY * 0.1, yaw: gazeX * 0.12 };
  },
  writing(t) {
    const gazeX = -0.45 + 0.9 * ((t % 2.2) / 2.2) + Math.sin(t * 22) * 0.03;
    return {
      gazeX,
      gazeY: 0.55,
      pitch: 0.24,
      yaw: gazeX * 0.1,
      roll: Math.sin(t * 3) * 0.02,
      eyeOpen: 0.9,
      hop: Math.max(0, Math.sin((t * TAU) / 0.55)) * 0.6,
    };
  },
  focused: (t, noise) => ({
    gazeX: noise.smooth(1, t * 0.25) * 0.08,
    gazeY: 0.05,
    lidInner: 0.42,
    lidOuter: 0.3,
    scale: 1.05,
    pitch: 0.08,
  }),
  happy(t, _noise, ambient = "lively") {
    const cycle = ambient === "lively" ? happyCycle(t) : null;
    const hop = cycle ? cycle.air * 6 : quietOnset(t);
    const squashY = 1 + hop * 0.006 - (cycle ? cycle.land * 0.08 : 0);
    return {
      eyeKind: "happy",
      hop,
      squashY,
      squashX: 2 - squashY,
      roll: cycle ? Math.sin((t * TAU) / 1.9) * 0.08 : Math.sin(t * 3) * Math.exp(-t * 2) * 0.04,
      blinks: false,
      attentive: true,
    };
  },
  love(t, _noise, ambient = "lively") {
    const lively = ambient === "lively";
    const hop = lively ? 2 + Math.sin(t * 2.2) * 1.5 : quietOnset(t);
    return {
      eyeKind: "heart",
      eyeScale: 1.1 + (lively ? loveBeat(t) * 0.2 : hop * 0.025),
      roll: lively ? Math.sin(t * 1.6) * 0.1 : Math.sin(t * 2) * Math.exp(-t * 2) * 0.025,
      hop,
      gazeY: -0.1,
      blinks: false,
      attentive: true,
      particles: "heart",
    };
  },
  surprised(t) {
    const jump = surprisedPulse(t);
    return {
      hop: jump * 9,
      squashY: 1 + jump * 0.1,
      squashX: 1 - jump * 0.07,
      eyeScale: 1.32,
      eyeOpen: 1.1,
      pitch: -0.1,
      scale: 1.03,
      blinks: t > 2.2,
      attentive: true,
      particles: t < 1.6 ? "exclaim" : null,
    };
  },
  confused(t, noise) {
    const swap = sway(t, 2.6);
    return {
      roll: 0.17 + Math.sin(t * 0.9) * 0.04,
      eyeScaleL: 1 + 0.2 * swap,
      eyeScaleR: 1 - 0.2 * swap,
      gazeX: noise.smooth(1, t * 0.6) * 0.35,
      gazeY: -0.15 + noise.smooth(2, t * 0.5) * 0.15,
      yaw: noise.smooth(3, t * 0.4) * 0.18,
      particles: "question",
    };
  },
  sorry: (t, noise) => ({
    lidOuter: 0.5,
    lidInner: 0.05,
    gazeX: noise.smooth(1, t * 0.3) * 0.12,
    gazeY: 0.6,
    pitch: 0.26,
    hop: -2.5,
    squashY: 0.95,
    squashX: 1.04,
    eyeOpen: 0.85,
    particles: "sweat",
  }),
  dizzy(t) {
    const sin = Math.sin(t * 3.2);
    return {
      eyeKind: "spiral",
      eyeSpin: t * 7,
      roll: sin * 0.2,
      yaw: Math.cos(t * 3.2) * 0.22,
      pitch: sin * 0.12,
      x: Math.sin(t * 1.6) * 2.5,
      blinks: false,
    };
  },
  drowsy(t) {
    const p = (t % 3.6) / 3.6;
    const droop = p < 0.85 ? (p / 0.85) ** 2 : 1 - (p - 0.85) / 0.15;
    return {
      eyeOpen: 0.6 - droop * 0.5,
      lidInner: 0.15,
      lidOuter: 0.15,
      pitch: 0.05 + droop * 0.22,
      gazeY: 0.25,
      roll: droop * 0.06,
      blinks: false,
    };
  },
  asleep: () => ASLEEP,
};
