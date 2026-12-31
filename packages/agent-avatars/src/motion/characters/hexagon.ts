import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { arch, bump, clamp01, easeInOutCubic } from "../math.ts";
import { happyCycle } from "../moods.ts";
import {
  ambient,
  bounceSeries,
  defineCharacter,
  livelyPivot,
  motion,
  peekMotion,
  pivotOnCorner,
  rigid,
  rockSeries,
  scaleSquash,
  stiffMotion,
  totalSeconds,
} from "./kit.ts";
import { lazy } from "./profile.ts";

const SIXTH = Math.PI / 3;
const STIFF = 1 / 3;

// Vertex radius is 1 and flat sits at `bottom`, placing the corner circles at `center`.
const corner = lazy(() => {
  const center = (1 - bodyGeometry("hexagon").bottom) / (1 - Math.cos(Math.PI / 6));
  return { x: center / 2, y: center * Math.sin(SIXTH), radius: 1 - center };
});

const tip = (roll: number) => pivotOnCorner(roll, corner(), BODY_RADIUS);
const clack = (strength: number) => ({ squashY: -0.035 * strength, squashX: 0.025 * strength });

const rock = rockSeries(
  [0.26, -0.26, 0.16, -0.08].map((angle) => ({ angle, seconds: 0.3 })),
  tip,
  { width: 0.021, delta: (impact) => clack(impact / 0.26) },
);

const BOUNCES = [
  { height: 14, seconds: 0.46 },
  { height: 5, seconds: 0.28 },
  { height: 1.5, seconds: 0.16 },
];
const BOUNCE_SECONDS = totalSeconds(BOUNCES);
const bounce = bounceSeries(BOUNCES, {
  air: ({ height }, { index, phase }) => ({
    roll: index === 0 ? 0.18 * Math.sin(Math.PI * phase) : 0,
    ...clack((bump(phase, 0, 0.08) + bump(phase, 1, 0.08)) * (height / 14)),
  }),
});

export const hexagon = defineCharacter({
  springs: {
    squash: [600, 40],
    roll: [300, 30],
  },
  motions: {
    spin: motion(1.3, (p) => {
      const wind = -0.15 * arch(p, 0, 0.16);
      const u = clamp01((p - 0.1) / 0.9) * 6;
      const step = Math.min(5, Math.floor(u));
      const within = u - step;
      const knock = bump(within, 0.59, 0.07);
      return {
        yaw: (step + easeInOutCubic(clamp01(within / 0.55))) * SIXTH + wind,
        roll: 0.03 * knock,
        ...clack(0.8 * knock),
      };
    }),
    wiggle: motion(1.2, (p) => rock(p * 1.2)),
    bounce: motion(BOUNCE_SECONDS, (p) => bounce(p * BOUNCE_SECONDS)),
    jump: stiffMotion("jump", STIFF),
    peek: peekMotion((e) => tip(-0.4 * e)),
    poke: motion(0.8, (p, params) => ({
      ...tip(params.x * (0.3 * arch(p, 0, 0.55) - 0.06 * arch(p, 0.55, 0.8))),
      ...clack(bump(p, 0.55, 0.05) + 0.4 * bump(p, 0.8, 0.05)),
      ...pokeRecoil(p, params, { yaw: 0.4, pitch: 0.3 }),
    })),
    settle: motion(0.5, (p) => ({
      hop: 1.5 * arch(p, 0, 0.45),
      ...clack(bump(p, 0.5, 0.07)),
      ...settleBlink(p),
    })),
  },
  moods: {
    thinking: (shared) => ({ ...shared, roll: Math.round((shared.roll ?? 0) / 0.05) * 0.05 }),
    happy: (shared, t, _noise, level) => {
      const pose = scaleSquash(shared, STIFF);
      if (level !== "lively") return pose;
      const { air, side } = happyCycle(t);
      return { ...pose, roll: (pose.roll ?? 0) + 0.12 * side * air };
    },
    surprised: rigid(STIFF),
    sorry: rigid(STIFF),
    confused: livelyPivot(tip),
    dizzy: livelyPivot(tip),
  },
  ambient: {
    // Corner rock travels too far for a quiet list, so only the ratchet spin is added.
    happy: ambient([4, 8], ["spin", "wink"]),
  },
});
