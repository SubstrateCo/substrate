import { BODY_RADIUS } from "../frame/frame.ts";
import { MOTIONS } from "../gestures/gestures.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter, MoodAdjust } from "./character.ts";

// A round rubber ball. It has no corner to tip on, so on the floor a turn is a roll: it travels
// the arc it turns, x = radius * roll. The shared jump, bounce, poke and squash are already a
// ball's, so they stay.

const TAU = Math.PI * 2;
const PEEK_TRAVEL = 13;
const ROCK = 0.18;
const ORBIT_TRAVEL = 13;
const DIZZY_ROCK = 0.24;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const easeInOutSine = (x: number) => -(Math.cos(Math.PI * x) - 1) / 2;

/** Turns the ball by `roll` and moves it the same arc along the floor. */
const rolled = (roll: number, delta: PoseDelta = {}): PoseDelta => ({
  ...delta,
  roll,
  x: BODY_RADIUS * roll,
});

/** A lively mood whose sway becomes a roll: the ball travels with its tilt. */
const rolling: MoodAdjust = (shared, _t, _noise, ambient) =>
  ambient === "lively" ? { ...shared, x: BODY_RADIUS * (shared.roll ?? 0) } : shared;

export const circle: BodyCharacter = {
  // Roll and travel share one spring, so a roll stays a roll while it settles.
  springs: { roll: { stiffness: 120, damping: 16 } },
  motions: {
    peek: {
      duration: 1.8,
      delta: (p) => {
        const e = smoothstep(0, 0.25, p) * (1 - smoothstep(0.75, 1, p));
        return rolled(-(PEEK_TRAVEL / BODY_RADIUS) * e, { yaw: -0.5 * e, gazeX: -0.7 * e });
      },
    },
    wiggle: {
      duration: 1,
      delta: (p) => {
        const fade = 1 - p;
        const squish = Math.sin(p * TAU * 6) * 0.05 * fade;
        return rolled(Math.sin(p * TAU * 3) * ROCK * fade, { squashX: squish, squashY: -squish });
      },
    },
    orbit: {
      duration: 3.2,
      delta: (p) => {
        const a = easeInOutSine(p) * TAU;
        return rolled((ORBIT_TRAVEL / BODY_RADIUS) * Math.sin(a), {
          z: 0.18 * (Math.cos(a) - 1),
          yaw: a,
          hop: 3 * Math.sin(a),
        });
      },
    },
    spinDizzy: {
      duration: 2.2,
      delta: (p) => {
        const t = p * 2.2;
        const spinFor = 0.95;
        if (t < spinFor) return MOTIONS.spinDizzy.delta(p, { x: 0, y: 0 });
        // It reels like a marble in a bowl: rolling to and fro until it stops.
        const s = t - spinFor;
        const envelope = Math.max(0, 1 - s / 1.25) ** 1.3;
        return rolled(DIZZY_ROCK * Math.sin(10 * s) * envelope, {
          hop: 1.2 * Math.sin(20 * s) * envelope,
          openL: 1 - (0.45 - 0.15 * Math.sin(21 * s)) * envelope,
          openR: 1 - (0.45 - 0.15 * Math.sin(21 * s + 1)) * envelope,
        });
      },
    },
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
};
