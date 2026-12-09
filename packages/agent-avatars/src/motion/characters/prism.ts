import type { AmbientLevel } from "../../config/presets.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { MOTIONS } from "../gestures/gestures.ts";
import type { MoodPose, PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { profile } from "./profile.ts";

const TAU = Math.PI * 2;
const APEX = -Math.PI / 2;
/** How far the apex reaches out at flex 1 and sinks at flex -1, as a share of its radius. */
const APEX_RISE = 0.1;
const APEX_SINK = 0.07;
const APEX_WIDTH = 0.32;
const FLEX_LIMIT = 1.25;

// The rest triangle is a polygon of radius 1 with corners of radius 0.3, scaled so the apex
// sits at 1. A base corner's centre is 0.4 out at 30 degrees below the horizontal.
const UNIT = BODY_RADIUS / 0.7;
const CORNER_X = 0.4 * Math.cos(Math.PI / 6) * UNIT;
const CORNER_Y = 0.4 * Math.sin(Math.PI / 6) * UNIT;
const CORNER_R = 0.3 * UNIT;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/** Share of each sample that belongs to the apex. */
const APEX_WEIGHT = profile((angle) => {
  const off = Math.atan2(Math.sin(angle - APEX), Math.cos(angle - APEX));
  return Math.exp(-((off / APEX_WIDTH) ** 2));
});

/**
 * Roll the body onto the base corner on the side it leans to. The corner rolls on the floor
 * like a small wheel, so the body lifts and shifts instead of turning about its middle.
 */
function tip(angle: number): PoseDelta {
  const side = Math.sign(angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    roll: angle,
    x: side * CORNER_X * (1 - c) + CORNER_Y * s + CORNER_R * angle,
    hop: side * CORNER_X * s - CORNER_Y * (1 - c),
  };
}

/** Tips that fall from side to side. Each tip is a hump that lands on the base with a clunk. */
function rock(seconds: number, tips: readonly (readonly [angle: number, seconds: number])[]) {
  let start = 0;
  let angle = 0;
  let clunk = 0;
  for (const [size, length] of tips) {
    const phase = (seconds - start) / length;
    if (phase >= 0 && phase < 1) angle = size * Math.sin(phase * Math.PI);
    start += length;
    clunk += Math.abs(size) * bump(seconds, start, 0.05);
  }
  return { ...tip(angle), squashY: -0.3 * clunk, squashX: 0.18 * clunk };
}

const ROCK: readonly (readonly [number, number])[] = [
  [0.17, 0.4],
  [-0.11, 0.32],
  [0.05, 0.22],
];
const ROCK_SECONDS = ROCK.reduce((sum, [, s]) => sum + s, 0) + 0.1;

/** Mood poses lean on a corner only when lively; quiet lists keep the shared pose. */
function onCorner(shared: Partial<MoodPose>, ambient: AmbientLevel): Partial<MoodPose> {
  if (ambient !== "lively") return shared;
  const { x = 0, hop = 0 } = tip(shared.roll ?? 0);
  return { ...shared, x: (shared.x ?? 0) + x, hop: (shared.hop ?? 0) + hop };
}

export const prism: BodyCharacter = {
  // The apex is the pointer: it rises when the prism perks up and sinks when it sags.
  outline(base, { flex }) {
    const f = clamp(flex, -FLEX_LIMIT, FLEX_LIMIT);
    const reach = f > 0 ? f * APEX_RISE : f * APEX_SINK;
    return base.map((r, i) => r * (1 + reach * (APEX_WEIGHT[i] ?? 0)));
  },
  // Rigid: a stiff, well damped squash and a roll that does not wobble.
  springs: {
    roll: { stiffness: 240, damping: 26 },
    x: { stiffness: 240, damping: 26 },
    squashX: { stiffness: 500, damping: 36 },
    squashY: { stiffness: 500, damping: 36 },
  },
  motions: {
    wiggle: { duration: ROCK_SECONDS, delta: (p) => rock(p * ROCK_SECONDS, ROCK) },
    peek: {
      duration: 1.8,
      delta: (p) => {
        const e = smoothstep(0, 0.25, p) * (1 - smoothstep(0.75, 1, p));
        return { ...tip(-0.36 * e), yaw: -0.5 * e, gazeX: -0.7 * e, flex: 0.4 * e };
      },
    },
    jump: {
      duration: MOTIONS.jump.duration,
      delta: (p, params) => {
        const shared = MOTIONS.jump.delta(p, params);
        const squash = shared.squashY ?? 0;
        // The point leads in the air like an arrow and gives a little on the crouch and landing.
        return {
          ...shared,
          squashY: squash * 0.5,
          squashX: (shared.squashX ?? 0) * 0.5,
          flex: 0.8 * ((shared.hop ?? 0) / 16) + 2.5 * squash,
        };
      },
    },
    poke: {
      duration: 0.8,
      delta: (p, params) => {
        const decay = (1 - p) ** 2;
        const flinch = Math.sin(p * Math.PI) ** 0.6 * (1 - p);
        return {
          ...rock(p * 0.8, [
            [-params.x * 0.16, 0.42],
            [params.x * 0.06, 0.3],
          ]),
          flex: -0.6 * flinch,
          yaw: params.x * 0.45 * decay,
          pitch: params.y * 0.35 * decay,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
    slump: {
      duration: 0.9,
      delta: (p) => {
        const sag = Math.sin(p * Math.PI);
        return { ...tip(0.06 * sag), flex: -0.6 * sag, squashY: -0.05 * sag * (1 - p) };
      },
    },
    lookAround: {
      duration: 2.4,
      delta: (p) => {
        const look = Math.sin(p * TAU) * Math.sin(p * Math.PI);
        // The apex leans toward where it looks.
        return { ...tip(0.06 * look), yaw: 0.6 * look, gazeX: 0.8 * look };
      },
    },
  },
  moods: {
    happy(shared, t, _noise, ambient) {
      if (ambient !== "lively") return { ...shared, flex: 0.3 };
      const beat = t / 0.95;
      const phase = beat % 1;
      const side = Math.floor(beat) % 2 === 0 ? 1 : -1;
      const clunk = bump(phase, 0, 0.1) + bump(phase, 1, 0.1);
      return {
        ...shared,
        ...tip(side * 0.13 * Math.sin(phase * Math.PI)),
        squashY: 1 - clunk * 0.04,
        squashX: 1 + clunk * 0.03,
        flex: 0.3,
      };
    },
    // It sits and sways on its corners instead of floating.
    love: (shared, _t, _noise, ambient) => {
      const seated = ambient === "lively" ? { ...shared, hop: 0 } : shared;
      return { ...onCorner(seated, ambient), flex: 0.35 };
    },
    surprised: (shared) => ({ ...shared, flex: 0.4 + 0.5 * ((shared.hop ?? 0) / 9) }),
    confused: (shared, _t, _noise, ambient) => onCorner(shared, ambient),
    dizzy: (shared, _t, _noise, ambient) => onCorner(shared, ambient),
    focused: (shared) => ({ ...shared, flex: 0.2 }),
    sorry: (shared) => ({ ...shared, flex: -0.5 }),
    asleep: (shared) => ({ ...shared, flex: -0.3 }),
  },
};
