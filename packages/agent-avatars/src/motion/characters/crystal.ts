import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import type { MotionSpec } from "../gestures/gestures.ts";
import type { BodyCharacter } from "./character.ts";

const TAU = Math.PI * 2;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeInOutSine = (x: number) => -(Math.cos(Math.PI * x) - 1) / 2;
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/** The top shoulder of the gem in `bodies.ts`, where the two upper facets meet the sides. */
const SHOULDER_X = 0.65;
const SHOULDER_Y = -0.38;
/** How far the top point grows at flex 1, in body radii. */
const SPIRE_GROWTH = 0.14;

/** Struck glass: a fast, small vibration that dies within a quarter second. */
const RING_HZ = 11;
const RING_DECAY = 0.08;
const ring = (seconds: number) =>
  seconds < 0 ? 0 : Math.sin(seconds * TAU * RING_HZ) * Math.exp(-seconds / RING_DECAY);

/** Glass hardly gives: it keeps a quarter of the shared squash. */
const RIGID = 0.25;
const rigid = (value: number | undefined) => 1 + ((value ?? 1) - 1) * RIGID;

// The samples whose ray meets one of the two upper facets, with their ray direction.
const SPIRE = Array.from({ length: PROFILE_SAMPLES }, (_, i) => {
  const dx = Math.cos(profileAngle(i));
  const dy = Math.sin(profileAngle(i));
  return dy < 0 && -dy * SHOULDER_X > -SHOULDER_Y * Math.abs(dx) ? { dx: Math.abs(dx), dy } : null;
});

/** The top point moves up or down; the upper facets stay straight lines to the shoulders. */
function outline(base: readonly number[], { flex }: { flex: number }): readonly number[] {
  const apex = 1 + SPIRE_GROWTH * flex;
  const ex = -SHOULDER_X;
  const ey = SHOULDER_Y + apex;
  const out = Array.from<number>({ length: base.length });
  for (let i = 0; i < base.length; i++) {
    const ray = SPIRE[i];
    // Intersect the ray with the facet from the shoulder (0.65, -0.38) to the apex (0, -apex).
    out[i] = ray
      ? (SHOULDER_X * -ey - SHOULDER_Y * ex) / (ray.dx * -ey - ray.dy * ex)
      : (base[i] ?? 0);
  }
  return out;
}

const BOUNCES = [
  { height: 12, seconds: 0.42 },
  { height: 5, seconds: 0.28 },
  { height: 1.8, seconds: 0.17 },
];
const BOUNCE_SECONDS = BOUNCES.reduce((sum, b) => sum + b.seconds, 0);
const RING_TAIL = 0.25;

/** Hard bounces with no give: each landing rings instead of squashing. */
function bounceAt(seconds: number, scale = 1) {
  let start = 0;
  let hop = 0;
  let roll = 0;
  for (const { height, seconds: length } of BOUNCES) {
    const phase = (seconds - start) / length;
    if (phase >= 0 && phase < 1) hop = 4 * height * scale * phase * (1 - phase);
    roll += (0.04 * scale * height * ring(seconds - start - length)) / 12;
    start += length;
  }
  return { hop, roll };
}

const bounce: MotionSpec = {
  duration: BOUNCE_SECONDS + RING_TAIL,
  delta: (p) => bounceAt(p * (BOUNCE_SECONDS + RING_TAIL)),
};

const JUMP_SECONDS = 1;
const jump: MotionSpec = {
  duration: JUMP_SECONDS,
  delta: (p) => {
    if (p < 0.12) return { squashY: -0.03 * Math.sin((p / 0.12) * Math.PI) };
    if (p < 0.72) {
      const phase = (p - 0.12) / 0.6;
      const air = Math.sin(phase * Math.PI);
      // A jewel shows every face in the air and lands facing front again.
      return { hop: 16 * air, yaw: easeInOutSine(phase) * TAU, flex: 0.5 * air, gazeY: -0.3 * air };
    }
    const landed = (p - 0.72) * JUMP_SECONDS;
    return {
      roll: 0.04 * ring(landed) * (1 - p),
      squashY: -0.03 * Math.sin(clamp01(landed / 0.1) * Math.PI),
    };
  },
};

export const crystal: BodyCharacter = {
  outline,
  springs: {
    roll: { stiffness: 220, damping: 28 },
    x: { stiffness: 200, damping: 26 },
    yaw: { stiffness: 140, damping: 20 },
    squashX: { stiffness: 600, damping: 44 },
    squashY: { stiffness: 600, damping: 44 },
    flex: { stiffness: 200, damping: 24 },
  },
  motions: {
    poke: {
      duration: 0.7,
      delta: (p, { x, y }) => {
        const decay = (1 - p) ** 2;
        const s = p * 0.7;
        return {
          roll: 0.05 * ring(s) * (1 - p),
          scale: 0.012 * ring(s + 0.02) * (1 - p),
          yaw: x * 0.45 * decay,
          pitch: y * 0.35 * decay,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
    jump,
    bounce,
    spin: {
      duration: 1.4,
      delta: (p) => {
        // A display turn: even, no wind-up, then a crisp stop that rings.
        const turn = clamp01(p / 0.82);
        return {
          yaw: easeInOutSine(turn) * TAU,
          hop: 2 * Math.sin(turn * Math.PI),
          roll: 0.025 * ring((p - 0.82) * 1.4) * (1 - p),
        };
      },
    },
    spinBounce: {
      duration: 0.7 + BOUNCE_SECONDS + RING_TAIL,
      delta: (p) => {
        const t = p * (0.7 + BOUNCE_SECONDS + RING_TAIL);
        if (t >= 0.7) return bounceAt(t - 0.7, 0.6);
        return { yaw: easeInOutCubic(t / 0.7) * TAU, hop: Math.sin((t / 0.7) * Math.PI) * 3 };
      },
    },
    wiggle: {
      duration: 1.3,
      delta: (p) => {
        // A top on its point: the tilt circles round while it dies away.
        const fade = Math.sin(clamp01(p / 0.1) * (Math.PI / 2)) * (1 - p) ** 1.5;
        const a = p * TAU * 3;
        return { roll: 0.14 * Math.sin(a) * fade, yaw: 0.3 * (1 - Math.cos(a)) * fade };
      },
    },
    settle: {
      duration: 0.5,
      delta: (p) => {
        const lift = Math.sin(clamp01(p / 0.4) * Math.PI);
        const blink = 1 - 0.95 * bump(p, 0.3, 0.11);
        return {
          hop: 1.2 * lift,
          roll: 0.02 * ring((p - 0.4) * 0.5) * (1 - p),
          openL: blink,
          openR: blink,
        };
      },
    },
    slump: {
      duration: 0.9,
      delta: (p) => {
        const sag = Math.sin(p * Math.PI);
        return { roll: 0.1 * sag, hop: -1.2 * sag, flex: -0.4 * sag };
      },
    },
  },
  moods: {
    happy: (shared, t, _noise, ambient) => {
      const pose = { ...shared, squashX: rigid(shared.squashX), squashY: rigid(shared.squashY) };
      // Quiet avatars keep the rest outline.
      if (ambient === "lively") {
        pose.flex = 0.35;
        // Each landing of the shared happy hop (at 0.55 of its 0.95 s cycle) rings once.
        pose.roll = (shared.roll ?? 0) + 0.03 * ring((t % 0.95) - 0.55 * 0.95);
      }
      return pose;
    },
    love: (shared, t, _noise, ambient) => {
      const p = (t % 1.1) / 1.1;
      const beat = bump(p, 0.08, 0.06) + 0.6 * bump(p, 0.28, 0.06);
      return ambient === "lively" ? { ...shared, flex: 0.15 + 0.4 * beat } : shared;
    },
    surprised: (shared, t, _noise, ambient) => {
      // The point shoots up instead of the body stretching.
      const flex = 0.5 + 0.5 * Math.exp(-t * 3);
      const pose = { ...shared, squashX: 1, squashY: 1, flex };
      if (ambient === "lively") pose.roll = (shared.roll ?? 0) + 0.04 * ring(t - 0.45);
      return pose;
    },
    sorry: (shared, _t, _noise, ambient) => ({
      ...shared,
      squashX: 1,
      squashY: 1,
      flex: -0.5,
      roll: (shared.roll ?? 0) + (ambient === "lively" ? 0.06 : 0),
    }),
  },
  ambient: {
    waiting: {
      every: [8, 14],
      // A rare display turn; quiet avatars drop it, as `spin` is a big motion.
      picks: [
        { motion: "wink" },
        { motion: "lookAround" },
        { motion: "lookAround" },
        { motion: "spin" },
      ],
      space: [{ motion: "swoop" }, { motion: "flip" }],
    },
  },
};
