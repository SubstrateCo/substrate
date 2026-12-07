import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { MOTIONS, type MotionSpec } from "../gestures/gestures.ts";
import type { BodyCharacter } from "./character.ts";

const TAU = Math.PI * 2;

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Each round end is an arc whose centre sits 0.3 radius from the body centre. Tipped onto that
 * arc, the centre rises 0.3 * sin(roll) radii (33 units), so the pill rocks like a see-saw on its
 * ends and never sinks into the floor.
 */
const LIFT = 0.3 * 33;
const rock = (roll: number) => ({ roll, hop: LIFT * Math.abs(Math.sin(roll)) });

/** Seen end-on, the capsule is a circle as wide as it is tall: 0.7 of its length. */
const END_ON = 0.29;
const endOn = (spec: MotionSpec): MotionSpec => ({
  duration: spec.duration,
  delta: (p, params) => {
    const delta = spec.delta(p, params);
    return { ...delta, squashX: (delta.squashX ?? 0) - END_ON * Math.sin(delta.yaw ?? 0) ** 2 };
  },
});

// Flex is the pill's length: positive draws it out long and slim, negative short and tall.
const STRETCH = 0.07;
const SLIM = 0.05;

const ALONG = Array.from({ length: PROFILE_SAMPLES }, (_, i) => Math.cos(profileAngle(i)));

const HAPPY_ROCK = 0.22;
const HAPPY_SECONDS = 0.95;

export const pill: BodyCharacter = {
  outline(base, { flex }) {
    const length = clamp(flex, -1, 1);
    const out = Array.from<number>({ length: base.length });
    for (let i = 0; i < base.length; i++) {
      const ends = (ALONG[i] ?? 0) ** 2;
      out[i] = (base[i] ?? 0) * (1 + length * (STRETCH * ends - SLIM * (1 - ends)));
    }
    return out;
  },
  springs: {
    // A heavy see-saw: slow to tip, a little overshoot as it rocks back onto its base.
    roll: { stiffness: 90, damping: 10 },
    // It rolls freely about its long axis.
    pitch: { stiffness: 100, damping: 11 },
    // Soft along its length, firm across it.
    squashX: { stiffness: 260, damping: 14 },
    squashY: { stiffness: 480, damping: 22 },
    flex: { stiffness: 160, damping: 16 },
  },
  motions: {
    // "No" as a see-saw: it tips from one end onto the other.
    shake: {
      duration: 1,
      delta: (p) => {
        const wave = Math.sin(p * TAU * 2) * (1 - p);
        return { ...rock(0.16 * wave), yaw: 0.3 * wave, gazeX: 0.3 * wave };
      },
    },
    // An accordion along the long axis, with a small rock.
    wiggle: {
      duration: 1.1,
      delta: (p) => {
        const fade = 1 - p;
        const pulse = Math.sin(p * TAU * 4) * fade;
        return {
          ...rock(0.1 * Math.sin(p * TAU * 2) * fade),
          squashX: 0.08 * pulse,
          squashY: -0.04 * pulse,
          flex: 0.5 * pulse,
        };
      },
    },
    // It slides flat on its base, the leading end nosing down, drawn out long.
    peek: {
      duration: 1.8,
      delta: (p) => {
        const e = smoothstep(0, 0.25, p) * (1 - smoothstep(0.75, 1, p));
        return { ...rock(-0.08 * e), x: -14 * e, yaw: -0.5 * e, gazeX: -0.7 * e, flex: 0.7 * e };
      },
    },
    // A poke on one end tips it like a see-saw; along its length it gives more than across.
    poke: {
      duration: 0.8,
      delta: (p, { x, y }) => {
        const decay = (1 - p) ** 2;
        const jelly = Math.cos(p * TAU * 2.5) * decay;
        return {
          ...rock(x * 0.24 * Math.sin(p * TAU * 2) * (1 - p) ** 1.5),
          squashX: 0.14 * jelly,
          squashY: -0.08 * jelly,
          yaw: x * 0.3 * decay,
          pitch: y * 0.35 * decay,
          eyeKind: p < 0.4 ? "squeeze" : undefined,
        };
      },
    },
    // A log roll about its long axis: the face goes over the top and it stays on the floor.
    flip: {
      duration: 1.2,
      delta: (p, params) => ({
        pitch: MOTIONS.flip.delta(p, params).pitch,
        hop: 1.5 * Math.sin(p * Math.PI),
      }),
    },
    // It comes to rest with a small rock onto its flat base.
    settle: {
      duration: MOTIONS.settle.duration,
      delta: (p, params) => {
        const shared = MOTIONS.settle.delta(p, params);
        const { roll, hop } = rock(0.05 * Math.sin(p * TAU * 1.5) * (1 - p));
        return { ...shared, roll, hop: (shared.hop ?? 0) + hop };
      },
    },
    spin: endOn(MOTIONS.spin),
    turnAround: endOn(MOTIONS.turnAround),
    orbit: endOn(MOTIONS.orbit),
  },
  moods: {
    // It rocks end to end on its base instead of hopping.
    happy(shared, t, _noise, ambient) {
      if (ambient !== "lively") return shared;
      const roll = HAPPY_ROCK * Math.sin((t * TAU) / HAPPY_SECONDS);
      return { ...shared, ...rock(roll), squashX: 1, squashY: 1 };
    },
    // A slow cradle rock that stays on the floor.
    love(shared, t, _noise, ambient) {
      if (ambient !== "lively") return shared;
      return { ...shared, ...rock(0.12 * Math.sin(t * 1.6)) };
    },
    // The head tilt leans it onto one round end.
    confused(shared, _t, _noise, ambient) {
      if (ambient !== "lively") return shared;
      return { ...shared, hop: (shared.hop ?? 0) + rock(shared.roll ?? 0).hop };
    },
    dizzy(shared, t, _noise, ambient) {
      if (ambient !== "lively") return shared;
      return { ...shared, ...rock(0.26 * Math.sin(t * 3.2)) };
    },
    // It bunches up short and tall as it jumps.
    surprised(shared, t) {
      const jump = t < 0.45 ? Math.sin((t / 0.45) * Math.PI) : 0;
      return { ...shared, flex: -0.8 * jump };
    },
    // It draws its ends in.
    sorry: (shared) => ({ ...shared, flex: -0.5 }),
    // It lies stretched out long.
    asleep: (shared) => ({ ...shared, flex: 0.4 }),
  },
  ambient: {
    happy: {
      every: [4, 8],
      picks: [{ motion: "spinBounce" }, { motion: "flip" }, { motion: "wink" }],
    },
  },
};
