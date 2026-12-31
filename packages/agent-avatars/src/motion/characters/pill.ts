import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { MOTIONS, pokeRecoil, type Motion } from "../gestures/gestures.ts";
import { TAU } from "../math.ts";
import { HAPPY_PERIOD, surprisedPulse } from "../moods.ts";
import type { BodyCharacter } from "./character.ts";
import {
  ambient,
  defineCharacter,
  extendMotion,
  livelyPivot,
  peekMotion,
  whenLively,
} from "./kit.ts";
import { lazy, profile, scaledOutline } from "./profile.ts";

/**
 * Each round end is an arc whose centre sits 0.3 radius from the body centre. Tipped onto that
 * arc, the centre rises `0.3 * BODY_RADIUS * sin(roll)`, so the pill rocks like a see-saw on its
 * ends and never sinks into the floor.
 */
const LIFT = 0.3 * BODY_RADIUS;
const rock = (roll: number) => ({ roll, hop: LIFT * Math.abs(Math.sin(roll)) });

/** Seen end-on, the capsule is a circle as wide as it is tall: 0.7 of its length. */
const END_ON = 0.29;
const endOn = (name: Motion) =>
  extendMotion(name, (shared) => ({
    squashX: (shared.squashX ?? 0) - END_ON * Math.sin(shared.yaw ?? 0) ** 2,
  }));

// Flex is the pill's length: positive draws it out long and slim, negative short and tall.
const STRETCH = 0.07;
const SLIM = 0.05;

const stretchFactor = lazy(() =>
  profile((angle) => {
    const ends = Math.cos(angle) ** 2;
    return STRETCH * ends - SLIM * (1 - ends);
  }),
);

const HAPPY_ROCK = 0.22;

export const pill: BodyCharacter = defineCharacter({
  outline: scaledOutline(stretchFactor, { cap: 1 }),
  springs: {
    // A heavy see-saw: slow to tip, a little overshoot as it rocks back onto its base.
    roll: [90, 10],
    // It rolls freely about its long axis.
    pitch: [100, 11],
    // Soft along its length, firm across it.
    squashX: [260, 14],
    squashY: [480, 22],
    flex: [160, 16],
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
    peek: peekMotion((e) => ({ ...rock(-0.08 * e), x: -14 * e, flex: 0.7 * e })),
    // A poke on one end tips it like a see-saw; along its length it gives more than across.
    poke: {
      duration: 0.8,
      delta: (p, params) => {
        const jelly = Math.cos(p * TAU * 2.5) * (1 - p) ** 2;
        return {
          ...rock(params.x * 0.24 * Math.sin(p * TAU * 2) * (1 - p) ** 1.5),
          squashX: 0.14 * jelly,
          squashY: -0.08 * jelly,
          ...pokeRecoil(p, params, { yaw: 0.3 }),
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
    settle: extendMotion("settle", (shared, p) => {
      const { roll, hop } = rock(0.05 * Math.sin(p * TAU * 1.5) * (1 - p));
      return { roll, hop: (shared.hop ?? 0) + hop };
    }),
    spin: endOn("spin"),
    turnAround: endOn("turnAround"),
    orbit: endOn("orbit"),
  },
  moods: {
    // It rocks end to end on its base instead of hopping.
    happy: whenLively((shared, t) => ({
      ...shared,
      ...rock(HAPPY_ROCK * Math.sin((t * TAU) / HAPPY_PERIOD)),
      squashX: 1,
      squashY: 1,
    })),
    // A slow cradle rock that stays on the floor.
    love: livelyPivot(rock, { roll: (_shared, t) => 0.12 * Math.sin(t * 1.6), replace: true }),
    // The head tilt leans it onto one round end.
    confused: livelyPivot(rock),
    dizzy: livelyPivot(rock, { roll: (_shared, t) => 0.26 * Math.sin(t * 3.2), replace: true }),
    // It bunches up short and tall as it jumps.
    surprised: (shared, t) => ({ ...shared, flex: -0.8 * surprisedPulse(t) }),
    // It draws its ends in.
    sorry: -0.5,
    // It lies stretched out long.
    asleep: 0.4,
  },
  ambient: {
    happy: ambient([4, 8], ["spinBounce", "flip", "wink"]),
  },
});
