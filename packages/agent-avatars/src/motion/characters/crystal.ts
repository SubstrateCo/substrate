import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { arch, clamp01, easeInOutSine, ring, TAU } from "../math.ts";
import { HAPPY_PERIOD, happyCycle, loveBeat } from "../moods.ts";
import {
  ambient,
  bounceSeries,
  defineCharacter,
  motion,
  rigid,
  spinThen,
  totalSeconds,
  whenLively,
} from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

// Top shoulder in `bodies.ts`, where the two upper facets meet the sides.
const SHOULDER_X = 0.65;
const SHOULDER_Y = -0.38;

const chime = (seconds: number) => ring(seconds, 11, 12.5);
const stiff = rigid(0.25);

const spire = lazy(() =>
  profile((angle) => {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    return dy < 0 && -dy * SHOULDER_X > -SHOULDER_Y * Math.abs(dx)
      ? { dx: Math.abs(dx), dy }
      : null;
  }),
);

const BOUNCES = [
  { height: 12, seconds: 0.42 },
  { height: 5, seconds: 0.28 },
  { height: 1.8, seconds: 0.17 },
];
const BOUNCE_SECONDS = totalSeconds(BOUNCES, 0.25);
const bounceAt = bounceSeries(BOUNCES, {
  land: ({ height }, after, scale) => (0.04 * scale * height * chime(after)) / 12,
  finish: (roll) => ({ roll }),
});

export const crystal = defineCharacter({
  outline(base, { flex }, out) {
    if (flex === 0) return base;
    const rays = spire();
    const ex = -SHOULDER_X;
    const ey = SHOULDER_Y + 1 + 0.14 * flex;
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const ray = rays[i];
      // Intersect the ray with the straight upper facet from shoulder to grown apex.
      target[i] = ray
        ? (SHOULDER_X * -ey - SHOULDER_Y * ex) / (ray.dx * -ey - ray.dy * ex)
        : (base[i] ?? 0);
    }
    return target;
  },
  springs: {
    roll: [220, 28],
    x: [200, 26],
    yaw: [140, 20],
    squash: [600, 44],
    flex: [200, 24],
  },
  motions: {
    poke: motion(0.7, (p, params) => {
      const s = p * 0.7;
      return {
        roll: 0.05 * chime(s) * (1 - p),
        scale: 0.012 * chime(s + 0.02) * (1 - p),
        ...pokeRecoil(p, params),
      };
    }),
    jump: motion(1, (p) => {
      if (p < 0.12) return { squashY: -0.03 * arch(p, 0, 0.12) };
      if (p < 0.72) {
        const phase = (p - 0.12) / 0.6;
        const air = Math.sin(phase * Math.PI);
        return {
          hop: 16 * air,
          yaw: easeInOutSine(phase) * TAU,
          flex: 0.5 * air,
          gazeY: -0.3 * air,
        };
      }
      return {
        roll: 0.04 * chime(p - 0.72) * (1 - p),
        squashY: -0.03 * arch(p, 0.72, 0.82),
      };
    }),
    bounce: motion(BOUNCE_SECONDS, (p) => bounceAt(p * BOUNCE_SECONDS)),
    spin: motion(1.4, (p) => {
      const turn = clamp01(p / 0.82);
      return {
        yaw: easeInOutSine(turn) * TAU,
        hop: 2 * Math.sin(turn * Math.PI),
        roll: 0.025 * chime((p - 0.82) * 1.4) * (1 - p),
      };
    }),
    spinBounce: spinThen({ spin: 0.7, after: BOUNCE_SECONDS, follow: (s) => bounceAt(s, 0.6) }),
    wiggle: motion(1.3, (p) => {
      const fade = Math.sin(clamp01(p / 0.1) * (Math.PI / 2)) * (1 - p) ** 1.5;
      const a = p * TAU * 3;
      return { roll: 0.14 * Math.sin(a) * fade, yaw: 0.3 * (1 - Math.cos(a)) * fade };
    }),
    settle: motion(0.5, (p) => ({
      hop: 1.2 * arch(p, 0, 0.4),
      roll: 0.02 * chime((p - 0.4) * 0.5) * (1 - p),
      ...settleBlink(p),
    })),
    slump: motion(0.9, (p) => {
      const sag = Math.sin(p * Math.PI);
      return { roll: 0.1 * sag, hop: -1.2 * sag, flex: -0.4 * sag };
    }),
  },
  moods: {
    happy(shared, t, noise, level) {
      const pose = stiff(shared, t, noise, level);
      if (level !== "lively") return pose;
      return {
        ...pose,
        flex: 0.35,
        roll: (shared.roll ?? 0) + 0.03 * chime((happyCycle(t).phase - 0.55) * HAPPY_PERIOD),
      };
    },
    love: whenLively((shared, t) => ({ ...shared, flex: 0.15 + 0.4 * loveBeat(t) })),
    surprised: (shared, t, _noise, level) => ({
      ...shared,
      squashX: 1,
      squashY: 1,
      flex: 0.5 + 0.5 * Math.exp(-t * 3),
      roll: (shared.roll ?? 0) + (level === "lively" ? 0.04 * chime(t - 0.45) : 0),
    }),
    sorry: (shared, _t, _noise, level) => ({
      ...shared,
      squashX: 1,
      squashY: 1,
      flex: -0.5,
      roll: (shared.roll ?? 0) + (level === "lively" ? 0.06 : 0),
    }),
  },
  ambient: {
    waiting: ambient([8, 14], ["wink", "lookAround", "lookAround", "spin"], ["swoop", "flip"]),
  },
});
