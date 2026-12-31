import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { easeInOutSine, TAU, wobble } from "../math.ts";
import { defineCharacter, livelyPivot, motion, peekMotion, rollOnFloor, spinThen } from "./kit.ts";

const rolling = livelyPivot(rollOnFloor, { replace: true });

export const circle = defineCharacter({
  // Roll and travel share one spring, so a roll stays a roll while it settles.
  springs: { roll: [120, 16] },
  motions: {
    peek: peekMotion((e) => rollOnFloor(-(13 / BODY_RADIUS) * e)),
    wiggle: motion(1, (p) => {
      const squish = 0.05 * wobble(p, 6);
      return { ...rollOnFloor(0.18 * wobble(p, 3)), squashX: squish, squashY: -squish };
    }),
    orbit: motion(3.2, (p) => {
      const a = easeInOutSine(p) * TAU;
      return {
        ...rollOnFloor((13 / BODY_RADIUS) * Math.sin(a)),
        z: 0.18 * (Math.cos(a) - 1),
        yaw: a,
        hop: 3 * Math.sin(a),
      };
    }),
    spinDizzy: spinThen({
      spin: 0.95,
      after: 1.25,
      spinDelta: (u) => ({ yaw: 3 * TAU * u ** 2 }),
      follow: (s, phase) => {
        const envelope = Math.max(0, 1 - phase) ** 1.3;
        return {
          ...rollOnFloor(0.24 * Math.sin(10 * s) * envelope),
          hop: 1.2 * Math.sin(20 * s) * envelope,
          openL: 1 - (0.45 - 0.15 * Math.sin(21 * s)) * envelope,
          openR: 1 - (0.45 - 0.15 * Math.sin(21 * s + 1)) * envelope,
        };
      },
    }),
    slump: motion(0.9, (p) => {
      const sag = Math.sin(p * Math.PI) * (1 - p);
      return { squashY: -0.12 * sag, squashX: 0.08 * sag };
    }),
  },
  moods: { happy: rolling, love: rolling, dizzy: rolling },
});
