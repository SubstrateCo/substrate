import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { easeInOutCubic, smoothstep, TAU, wobble } from "../math.ts";
import { surprisedPulse } from "../moods.ts";
import { ambient, defineCharacter, motion, spinThen, whenLively } from "./kit.ts";
import { turned } from "./profile.ts";

// Leaf fall from `height` that lands at zero speed while swinging side to side.
function fall(q: number, height: number, sway: number, swings: number) {
  const swing = Math.sin(q * Math.PI * swings);
  const fade = 1 - q;
  return {
    hop: (height * (1 + Math.cos(Math.PI * q))) / 2 + 1.2 * swing * swing * fade,
    x: sway * swing * fade,
    flex: 0.9 * swing * fade,
  };
}

const DRAFTS: readonly [height: number, seconds: number, turn: number][] = [
  [8, 0.62, 0.5],
  [3.5, 0.5, -0.35],
  [1.2, 0.38, 0.2],
];

const UNSQUASHED = { squashX: 1, squashY: 1 };

export const snowflake = defineCharacter({
  // Steepest arm slope is 1.5 radii/rad, so 0.3 rad/flex keeps a 0.02 flex step under 0.01 radii.
  outline: (base, { clock, flex }, out) => {
    const turn = (clock / 24) * (Math.PI / 3) + flex * 0.3;
    return turn === 0 ? base : turned(base, turn, out);
  },
  tempo: {
    waiting: 0.6,
    listening: 0.6,
    reading: 0.5,
    writing: 0.5,
    focused: 0.4,
    working: 1.4,
    searching: 1.4,
    happy: 3,
    love: 2,
    surprised: 2,
    sorry: 0.5,
    dizzy: 5,
    drowsy: 0.25,
    asleep: 0,
  },
  springs: {
    hop: [110, 21],
    x: [70, 12],
    roll: [60, 9],
    squash: [500, 40],
    flex: [140, 13],
  },
  motions: {
    jump: motion(2.2, (p) => {
      if (p < 0.22) {
        const rise = Math.sin(((p / 0.22) * Math.PI) / 2);
        return { hop: 14 * rise, gazeY: -0.3 * rise };
      }
      const q = (p - 0.22) / 0.78;
      return { ...fall(q, 14, 6, 3), gazeY: -0.3 * (1 - smoothstep(0, 0.4, q)) };
    }),
    bounce: motion(1.5, (p) => {
      let t = p * 1.5;
      for (const [height, duration, turn] of DRAFTS) {
        if (t < duration) {
          const arc = Math.sin((t / duration) * Math.PI);
          return { hop: height * arc * arc, flex: turn * arc };
        }
        t -= duration;
      }
      return {};
    }),
    wiggle: motion(0.9, (p) => {
      const cold = Math.sin(p * Math.PI);
      const shake = Math.sin(p * TAU * 10) * cold;
      const squint = 1 - 0.25 * cold;
      return { x: 1.4 * shake, flex: 0.25 * shake, openL: squint, openR: squint };
    }),
    poke: motion(0.8, (p, params) => ({
      flex: (params.x < 0 ? -1 : 1) * 0.9 * wobble(p, 2.5, 2),
      hop: 3 * Math.sin(p * Math.PI) * (1 - p),
      ...pokeRecoil(p, params),
    })),
    settle: motion(0.6, (p) => ({
      hop: 1.5 * Math.sin(Math.PI * p) ** 2,
      flex: 0.3 * wobble(p, 1.5),
      ...settleBlink(p),
    })),
    spinBounce: spinThen({
      spin: 0.8,
      after: 1.2,
      spinDelta: (q) => ({ yaw: easeInOutCubic(q) * TAU, hop: 6 * Math.sin((q * Math.PI) / 2) }),
      follow: (_s, phase) => fall(phase, 6, 3, 2),
    }),
  },
  moods: {
    happy: whenLively(
      (shared, t) => ({ ...shared, ...UNSQUASHED, hop: 3 + 2.5 * Math.sin((t * TAU) / 1.9) }),
      UNSQUASHED,
    ),
    surprised: (shared, t) => ({ ...shared, ...UNSQUASHED, flex: 0.6 * surprisedPulse(t) }),
    sorry: UNSQUASHED,
  },
  ambient: {
    waiting: ambient([6, 12], ["lookAround", "wiggle", "wink"]),
  },
});
