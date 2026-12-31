import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { MOTIONS, pokeRecoil, type Motion } from "../gestures/gestures.ts";
import { TAU, wobble } from "../math.ts";
import { happyCycle, surprisedPulse } from "../moods.ts";
import {
  ambient,
  defineCharacter,
  extendMotion,
  livelyPivot,
  motion,
  peekMotion,
  whenLively,
} from "./kit.ts";
import { lazy, profile, scaledOutline } from "./profile.ts";

// Round ends sit 0.3 radii from center, so tipping lifts the center by 0.3 * BODY_RADIUS * |sin(roll)|.
const rock = (roll: number) => ({ roll, hop: 0.3 * BODY_RADIUS * Math.abs(Math.sin(roll)) });

// End-on, the capsule narrows to a circle (0.71 of its length).
const endOn = (name: Motion) =>
  extendMotion(name, (shared) => ({
    squashX: (shared.squashX ?? 0) - 0.29 * Math.sin(shared.yaw ?? 0) ** 2,
  }));

const stretchFactor = lazy(() =>
  profile((angle) => {
    const ends = Math.cos(angle) ** 2;
    return 0.07 * ends - 0.05 * (1 - ends);
  }),
);

export const pill = defineCharacter({
  outline: scaledOutline(stretchFactor, { cap: 1 }),
  springs: {
    roll: [90, 10],
    pitch: [100, 11],
    squashX: [260, 14],
    squashY: [480, 22],
    flex: [160, 16],
  },
  motions: {
    shake: motion(1, (p) => {
      const wave = wobble(p, 2);
      return { ...rock(0.16 * wave), yaw: 0.3 * wave, gazeX: 0.3 * wave };
    }),
    wiggle: motion(1.1, (p) => {
      const pulse = wobble(p, 4);
      return {
        ...rock(0.1 * wobble(p, 2)),
        squashX: 0.08 * pulse,
        squashY: -0.04 * pulse,
        flex: 0.5 * pulse,
      };
    }),
    peek: peekMotion((e) => ({ ...rock(-0.08 * e), x: -14 * e, flex: 0.7 * e })),
    poke: motion(0.8, (p, params) => {
      const jelly = Math.cos(p * TAU * 2.5) * (1 - p) ** 2;
      return {
        ...rock(params.x * 0.24 * wobble(p, 2, 1.5)),
        squashX: 0.14 * jelly,
        squashY: -0.08 * jelly,
        ...pokeRecoil(p, params, { yaw: 0.3 }),
      };
    }),
    flip: motion(1.2, (p, params) => ({
      pitch: MOTIONS.flip.delta(p, params).pitch,
      hop: 1.5 * Math.sin(p * Math.PI),
    })),
    settle: extendMotion("settle", (shared, p) => {
      const { roll, hop } = rock(0.05 * wobble(p, 1.5));
      return { roll, hop: (shared.hop ?? 0) + hop };
    }),
    spin: endOn("spin"),
    turnAround: endOn("turnAround"),
    orbit: endOn("orbit"),
  },
  moods: {
    happy: whenLively((shared, t) => ({
      ...shared,
      ...rock(0.22 * Math.sin(happyCycle(t).phase * TAU)),
      squashX: 1,
      squashY: 1,
    })),
    love: livelyPivot(rock, { roll: (_shared, t) => 0.12 * Math.sin(t * 1.6), replace: true }),
    confused: livelyPivot(rock),
    dizzy: livelyPivot(rock, { roll: (_shared, t) => 0.26 * Math.sin(t * 3.2), replace: true }),
    surprised: (shared, t) => ({ ...shared, flex: -0.8 * surprisedPulse(t) }),
    sorry: -0.5,
    asleep: 0.4,
  },
  ambient: {
    happy: ambient([4, 8], ["spinBounce", "flip", "wink"]),
  },
});
