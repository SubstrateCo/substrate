import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { pokeRecoil } from "../gestures/gestures.ts";
import { bump, shortAngle, TAU } from "../math.ts";
import { happyCycle } from "../moods.ts";
import {
  defineCharacter,
  extendMotion,
  livelyPivot,
  motion,
  peekMotion,
  pivotOnCorner,
  rockSeries,
  totalSeconds,
  whenLively,
} from "./kit.ts";
import { lazy, profile, scaledOutline } from "./profile.ts";

// Base corner centers sit 0.4 radii out at 30 deg below horizontal, with corner radius 0.3, scaled by 1/0.7.
const corner = lazy(() => {
  const unit = BODY_RADIUS / 0.7;
  return {
    x: 0.4 * Math.cos(Math.PI / 6) * unit,
    y: 0.4 * Math.sin(Math.PI / 6) * unit,
    radius: 0.3 * unit,
  };
});

const apexWeight = lazy(() => profile((angle) => bump(shortAngle(angle + Math.PI / 2), 0, 0.32)));
const tip = (angle: number) => pivotOnCorner(angle, corner());

const CLUNK = { width: 0.05, delta: (c: number) => ({ squashY: -0.3 * c, squashX: 0.18 * c }) };
const ROCK = [
  { angle: 0.17, seconds: 0.4 },
  { angle: -0.11, seconds: 0.32 },
  { angle: 0.05, seconds: 0.22 },
];
const ROCK_SECONDS = totalSeconds(ROCK, 0.1);
const wiggleRock = rockSeries(ROCK, tip, CLUNK);
const pokeRock = rockSeries(
  [
    { angle: -0.16, seconds: 0.42 },
    { angle: 0.06, seconds: 0.3 },
  ],
  tip,
  CLUNK,
);

export const prism = defineCharacter({
  outline: scaledOutline(apexWeight, { cap: 1.25, positive: 0.1, negative: 0.07 }),
  springs: {
    rollX: [240, 26],
    squash: [500, 36],
  },
  motions: {
    wiggle: motion(ROCK_SECONDS, (p) => wiggleRock(p * ROCK_SECONDS)),
    peek: peekMotion((e) => ({ ...tip(-0.36 * e), flex: 0.4 * e })),
    jump: extendMotion("jump", (shared) => {
      const squash = shared.squashY ?? 0;
      return {
        squashY: squash * 0.5,
        squashX: (shared.squashX ?? 0) * 0.5,
        flex: 0.8 * ((shared.hop ?? 0) / 16) + 2.5 * squash,
      };
    }),
    poke: motion(0.8, (p, params) => ({
      ...pokeRock(p * 0.8, params.x),
      flex: -0.6 * Math.sin(p * Math.PI) ** 0.6 * (1 - p),
      ...pokeRecoil(p, params),
    })),
    slump: motion(0.9, (p) => {
      const sag = Math.sin(p * Math.PI);
      return { ...tip(0.06 * sag), flex: -0.6 * sag, squashY: -0.05 * sag * (1 - p) };
    }),
    lookAround: motion(2.4, (p) => {
      const look = Math.sin(p * TAU) * Math.sin(p * Math.PI);
      return { ...tip(0.06 * look), yaw: 0.6 * look, gazeX: 0.8 * look };
    }),
  },
  moods: {
    happy: whenLively((shared, t) => {
      const { phase, side } = happyCycle(t);
      const thump = bump(phase, 0, 0.1) + bump(phase, 1, 0.1);
      return {
        ...shared,
        ...tip(side * 0.13 * Math.sin(phase * Math.PI)),
        squashY: 1 - thump * 0.04,
        squashX: 1 + thump * 0.03,
        flex: 0.3,
      };
    }, 0.3),
    love: whenLively((shared) => {
      const { x, hop } = tip(shared.roll ?? 0);
      return { ...shared, x: (shared.x ?? 0) + x, hop, flex: 0.35 };
    }, 0.35),
    surprised: (shared) => ({ ...shared, flex: 0.4 + 0.5 * ((shared.hop ?? 0) / 9) }),
    confused: livelyPivot(tip),
    dizzy: livelyPivot(tip),
    focused: 0.2,
    sorry: -0.5,
    asleep: -0.3,
  },
});
