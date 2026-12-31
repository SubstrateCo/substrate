import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { pokeRecoil } from "../gestures/gestures.ts";
import { bump, shortAngle, TAU } from "../math.ts";
import { HAPPY_PERIOD } from "../moods.ts";
import type { BodyCharacter } from "./character.ts";
import {
  defineCharacter,
  extendMotion,
  livelyPivot,
  peekMotion,
  pivotOnCorner,
  totalSeconds,
  whenLively,
} from "./kit.ts";
import { lazy, profile, scaledOutline } from "./profile.ts";

const APEX = -Math.PI / 2;
/** How far the apex reaches out at flex 1 and sinks at flex -1, as a share of its radius. */
const APEX_RISE = 0.1;
const APEX_SINK = 0.07;
const APEX_WIDTH = 0.32;
const FLEX_LIMIT = 1.25;

// The rest triangle is a polygon of radius 1 with corners of radius 0.3, scaled so the apex
// sits at 1. A base corner's centre is 0.4 out at 30 degrees below the horizontal.
const UNIT = BODY_RADIUS / 0.7;
const corner = lazy(() => ({
  x: 0.4 * Math.cos(Math.PI / 6) * UNIT,
  y: 0.4 * Math.sin(Math.PI / 6) * UNIT,
  radius: 0.3 * UNIT,
}));

/** Share of each sample that belongs to the apex. */
const apexWeight = lazy(() =>
  profile((angle) => {
    const off = shortAngle(angle - APEX);
    return Math.exp(-((off / APEX_WIDTH) ** 2));
  }),
);

/**
 * Roll the body onto the base corner on the side it leans to. The corner rolls on the floor
 * like a small wheel, so the body lifts and shifts instead of turning about its middle.
 */
const tip = (angle: number) => pivotOnCorner(angle, corner());

/** Tips that fall from side to side. Each tip is a hump that lands on the base with a clunk. */
function rock(seconds: number, tips: readonly { angle: number; seconds: number }[]) {
  let start = 0;
  let angle = 0;
  let clunk = 0;
  for (const { angle: size, seconds: length } of tips) {
    const phase = (seconds - start) / length;
    if (phase >= 0 && phase < 1) angle = size * Math.sin(phase * Math.PI);
    start += length;
    clunk += Math.abs(size) * bump(seconds, start, 0.05);
  }
  return { ...tip(angle), squashY: -0.3 * clunk, squashX: 0.18 * clunk };
}

const ROCK = [
  { angle: 0.17, seconds: 0.4 },
  { angle: -0.11, seconds: 0.32 },
  { angle: 0.05, seconds: 0.22 },
];
const ROCK_SECONDS = totalSeconds(ROCK, 0.1);

export const prism: BodyCharacter = defineCharacter({
  // The apex is the pointer: it rises when the prism perks up and sinks when it sags.
  outline: scaledOutline(apexWeight, { cap: FLEX_LIMIT, positive: APEX_RISE, negative: APEX_SINK }),
  // Rigid: a stiff, well damped squash and a roll that does not wobble.
  springs: {
    rollX: [240, 26],
    squash: [500, 36],
  },
  motions: {
    wiggle: { duration: ROCK_SECONDS, delta: (p) => rock(p * ROCK_SECONDS, ROCK) },
    peek: peekMotion((e) => ({ ...tip(-0.36 * e), flex: 0.4 * e })),
    jump: extendMotion("jump", (shared) => {
      const squash = shared.squashY ?? 0;
      // The point leads in the air like an arrow and gives a little on the crouch and landing.
      return {
        squashY: squash * 0.5,
        squashX: (shared.squashX ?? 0) * 0.5,
        flex: 0.8 * ((shared.hop ?? 0) / 16) + 2.5 * squash,
      };
    }),
    poke: {
      duration: 0.8,
      delta: (p, params) => {
        const flinch = Math.sin(p * Math.PI) ** 0.6 * (1 - p);
        return {
          ...rock(p * 0.8, [
            { angle: -params.x * 0.16, seconds: 0.42 },
            { angle: params.x * 0.06, seconds: 0.3 },
          ]),
          flex: -0.6 * flinch,
          ...pokeRecoil(p, params),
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
    happy: whenLively((shared, t) => {
      const beat = t / HAPPY_PERIOD;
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
    }, 0.3),
    // It sits and sways on its corners instead of floating.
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
