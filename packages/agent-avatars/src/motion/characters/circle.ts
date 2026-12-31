import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { easeInOutSine, TAU } from "../math.ts";
import { defineCharacter, livelyPivot, peekMotion, rollOnFloor, spinThen } from "./kit.ts";

// A round rubber ball. It has no corner to tip on, so on the floor a turn is a roll: it travels
// the arc it turns, x = radius * roll. The shared jump, bounce, poke and squash are already a
// ball's, so they stay.

const PEEK_TRAVEL = 13;
const ROCK = 0.18;
const ORBIT_TRAVEL = 13;
const DIZZY_ROCK = 0.24;

/** A lively mood whose sway becomes a roll: the ball travels with its tilt. */
const rolling = livelyPivot(rollOnFloor, { replace: true });

export const circle = defineCharacter({
  // Roll and travel share one spring, so a roll stays a roll while it settles.
  springs: { roll: [120, 16] },
  motions: {
    peek: peekMotion((e) => rollOnFloor(-(PEEK_TRAVEL / BODY_RADIUS) * e)),
    wiggle: {
      duration: 1,
      delta: (p) => {
        const fade = 1 - p;
        const squish = Math.sin(p * TAU * 6) * 0.05 * fade;
        return {
          ...rollOnFloor(Math.sin(p * TAU * 3) * ROCK * fade),
          squashX: squish,
          squashY: -squish,
        };
      },
    },
    orbit: {
      duration: 3.2,
      delta: (p) => {
        const a = easeInOutSine(p) * TAU;
        return {
          ...rollOnFloor((ORBIT_TRAVEL / BODY_RADIUS) * Math.sin(a)),
          z: 0.18 * (Math.cos(a) - 1),
          yaw: a,
          hop: 3 * Math.sin(a),
        };
      },
    },
    spinDizzy: spinThen({
      spin: 0.95,
      after: 1.25,
      spinDelta: (u) => ({ yaw: 3 * TAU * u ** 2 }),
      follow: (s, phase) => {
        // It reels like a marble in a bowl: rolling to and fro until it stops.
        const envelope = Math.max(0, 1 - phase) ** 1.3;
        return {
          ...rollOnFloor(DIZZY_ROCK * Math.sin(10 * s) * envelope),
          hop: 1.2 * Math.sin(20 * s) * envelope,
          openL: 1 - (0.45 - 0.15 * Math.sin(21 * s)) * envelope,
          openR: 1 - (0.45 - 0.15 * Math.sin(21 * s + 1)) * envelope,
        };
      },
    }),
    slump: {
      duration: 0.9,
      delta: (p) => {
        // It sags like a soft ball, without the shared lean.
        const sag = Math.sin(p * Math.PI) * (1 - p);
        return { squashY: -0.12 * sag, squashX: 0.08 * sag };
      },
    },
  },
  moods: {
    happy: rolling,
    love: rolling,
    dizzy: rolling,
  },
});
