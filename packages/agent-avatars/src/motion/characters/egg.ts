import type { AmbientLevel } from "../../config/presets.ts";
import type { MoodPose, PoseDelta } from "../pose.ts";
import type { BodyCharacter, MoodAdjust } from "./character.ts";

const TAU = Math.PI * 2;

/**
 * The egg rocks on its round base like a roly-poly toy. The contact point stays put, so the
 * centre travels sideways by its height above the floor for each radian of roll.
 */
const ROCK_X = 33;
/** How far a careful egg leaves the floor, in view units (the shared jump goes 16). */
const JUMP_HEIGHT = 8;
/** A hard shell gives very little. */
const SHELL_GIVE = 0.05;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

/** A roll about the base: the body turns and its centre slides with it. */
const rock = (roll: number): PoseDelta => ({ roll, x: ROCK_X * roll });

/** A rock that starts upright, swings `cycles` times and dies away to upright at s = 1. */
const wobble = (s: number, size: number, cycles: number) =>
  size * Math.sin(TAU * cycles * clamp01(s)) * (1 - clamp01(s)) ** 2;

/** A firm squash: the shell flattens a little and widens a little less. */
const press = (amount: number): PoseDelta => ({
  squashY: -SHELL_GIVE * amount,
  squashX: SHELL_GIVE * 0.7 * amount,
});

function jump(p: number): PoseDelta {
  const crouch = p < 0.2 ? Math.sin((p / 0.2) * Math.PI) : 0;
  const air = p > 0.15 && p < 0.6 ? Math.sin(((p - 0.15) / 0.45) * Math.PI) : 0;
  const land = p > 0.6 && p < 0.75 ? Math.sin(((p - 0.6) / 0.15) * Math.PI) : 0;
  return {
    ...press(crouch + land),
    ...rock(wobble((p - 0.6) / 0.4, 0.12, 2)),
    hop: JUMP_HEIGHT * air,
    gazeY: -0.3 * air,
  };
}

/** Taps from inside: three knocks while the shell trembles. */
function hatch(p: number): PoseDelta {
  const envelope = Math.sin(p * Math.PI) ** 2;
  const knock = bump(p, 0.3, 0.04) + bump(p, 0.48, 0.04) + bump(p, 0.66, 0.04);
  return {
    ...rock(0.04 * Math.sin(TAU * 11 * p) * envelope),
    hop: 0.8 * knock,
    squashY: 0.03 * knock,
    eyeScale: 0.06 * knock,
  };
}

/** Lean out on the base, look, and swing back past upright before it stops. */
function peek(p: number): PoseDelta {
  const out = smoothstep(0, 0.25, p) * (1 - smoothstep(0.55, 0.75, p));
  const lean = -0.34 * out + wobble((p - 0.65) / 0.35, 0.1, 1.5);
  return { ...rock(lean), yaw: -0.5 * out, gazeX: -0.7 * out };
}

/** A lively mood's roll becomes a rock on the base. Quiet moods keep the shared pose. */
function rocked(pose: Partial<MoodPose>, ambient: AmbientLevel, roll = pose.roll ?? 0) {
  if (ambient !== "lively") return pose;
  return { ...pose, roll, x: (pose.x ?? 0) + ROCK_X * roll };
}

/** The shell keeps a fraction of the shared squash. */
function firm(pose: Partial<MoodPose>, keep = 0.4): Partial<MoodPose> {
  return {
    ...pose,
    squashX: 1 + ((pose.squashX ?? 1) - 1) * keep,
    squashY: 1 + ((pose.squashY ?? 1) - 1) * keep,
  };
}

const rocks: MoodAdjust = (shared, _t, _noise, ambient) => rocked(shared, ambient);

export const egg: BodyCharacter = {
  springs: {
    // Roll and travel share one spring so the centre stays over the rolling base.
    roll: { stiffness: 150, damping: 11 },
    x: { stiffness: 150, damping: 11 },
    squashX: { stiffness: 520, damping: 40 },
    squashY: { stiffness: 520, damping: 40 },
  },
  motions: {
    jump: { duration: 1.4, delta: jump },
    wiggle: { duration: 1.3, delta: hatch },
    peek: { duration: 2, delta: peek },
    poke: {
      duration: 1.2,
      delta: (p, { x, y }) => {
        const side = x >= 0 ? 1 : -1;
        const decay = (1 - p) ** 2;
        return {
          ...rock(wobble(p, 0.3 * side, 2.5)),
          ...press(bump(p, 0.04, 0.06)),
          yaw: x * 0.3 * decay,
          pitch: y * 0.25 * decay,
          eyeKind: p < 0.25 ? "squeeze" : undefined,
        };
      },
    },
    settle: {
      duration: 0.9,
      delta: (p) => {
        const blink = 1 - 0.95 * bump(p, 0.2, 0.08);
        return { ...rock(wobble(p, 0.05, 2)), openL: blink, openR: blink };
      },
    },
    slump: {
      duration: 1.4,
      delta: (p) => {
        // Tip over slowly, then swing back past upright and come to rest.
        const s = clamp01((p - 0.35) / 0.65);
        const lean =
          p < 0.35
            ? Math.sin((p / 0.35) * (Math.PI / 2))
            : Math.cos(TAU * 1.25 * s) * (1 - smoothstep(0, 1, s));
        return { ...rock(0.13 * lean), ...press(0.6 * Math.sin(p * Math.PI)) };
      },
    },
    spinBounce: {
      duration: 1.6,
      delta: (p) => {
        const t = p * 1.6;
        if (t < 0.7)
          return { yaw: easeInOutCubic(t / 0.7) * TAU, hop: Math.sin((t / 0.7) * Math.PI) * 4 };
        const s = (t - 0.7) / 0.9;
        return { ...rock(wobble(s, 0.14, 2)), ...press(bump(s, 0, 0.08)) };
      },
    },
  },
  moods: {
    waiting: rocks,
    thinking: rocks,
    confused: rocks,
    drowsy: rocks,
    love: rocks,
    dizzy: (shared, _t, _noise, ambient) =>
      ambient === "lively" ? { ...shared, x: ROCK_X * (shared.roll ?? 0) } : shared,
    happy: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return firm(shared);
      const pose = firm({ ...shared, hop: (shared.hop ?? 0) * 0.3 });
      return rocked(pose, ambient, 0.13 * Math.sin((t * TAU) / 1.1));
    },
    surprised: (shared, t, _noise, ambient) => {
      const pose = firm(shared);
      if (ambient !== "lively") return pose;
      // A smaller start, and the landing sets the shell rocking.
      const careful = { ...pose, hop: (pose.hop ?? 0) * 0.6 };
      return rocked(careful, ambient, wobble((t - 0.45) / 1.6, 0.1, 2.5));
    },
    sorry: (shared) => firm(shared),
  },
  ambient: {
    thinking: { every: [7, 12], picks: [{ motion: "wiggle" }] },
  },
};
