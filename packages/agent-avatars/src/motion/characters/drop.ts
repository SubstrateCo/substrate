import { pokeRecoil, settleBlink, wakeEyes } from "../gestures/gestures.ts";
import { arch, bump, clamp, shortAngle, smoothstep, TAU, window, wobble } from "../math.ts";
import { drowsyDroop, happyCycle, surprisedPulse } from "../moods.ts";
import type { PoseDelta } from "../pose.ts";
import { bounceSeries, defineCharacter, motion, totalSeconds, whenLively } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

// Per-sample weights fall to zero under the belly, where the eyes sit.
const offset = (angle: number) => shortAngle(angle + Math.PI / 2);
const weights = lazy(() => ({
  tip: profile((angle) => bump(offset(angle), 0, 0.45)),
  side: profile((angle) => Math.cos(angle) ** 2),
  lean: profile((angle) => {
    const x = offset(angle) / 0.5;
    return x * Math.exp(0.5 - 0.5 * x * x);
  }),
}));

const splash = (r: number, size: number): PoseDelta => {
  const ripple = size * wobble(r, 1.5, 2);
  return { squashY: -0.24 * ripple, squashX: 0.2 * ripple, flex: -ripple };
};

const HOPS = [
  { height: 14, seconds: 0.5 },
  { height: 5, seconds: 0.3 },
];
const HOPS_SECONDS = totalSeconds(HOPS);
const BOUNCE_SECONDS = HOPS_SECONDS + 0.7;
const bounceAt = bounceSeries(HOPS, {
  air({ height }, { index, phase }) {
    const k = height / 14;
    const contact =
      (index > 0 ? bump(phase, 0, 0.12) : 0) + (index < HOPS.length - 1 ? bump(phase, 1, 0.12) : 0);
    return {
      squashY: -0.2 * k * contact,
      squashX: 0.16 * k * contact,
      flex: k * (0.3 * Math.sin(phase * Math.PI) - 0.9 * contact),
    };
  },
  finish: (_impact, _pose, seconds) =>
    seconds >= HOPS_SECONDS ? splash((seconds - HOPS_SECONDS) / 0.7, 0.6) : {},
});

export const drop = defineCharacter({
  outline(base, { clock, flex }, out) {
    // Only a stirred drop sways, so a calm one keeps its cached path.
    if (flex === 0) return base;
    const { tip: tipWeight, side: sideWeight, lean: leanWeight } = weights();
    const f = clamp(flex, -1, 1);
    const sway = 0.65 * Math.sin(clock * 1.3) + 0.35 * Math.sin(clock * 0.53 + 2);
    const lean = 0.04 * Math.min(1, 2 * Math.abs(f)) * sway;
    const tipScale = 0.09 * f;
    const sideScale = 0.06 * f;
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      target[i] =
        (base[i] ?? 0) *
        (1 +
          tipScale * (tipWeight[i] ?? 0) -
          sideScale * (sideWeight[i] ?? 0) +
          lean * (leanWeight[i] ?? 0));
    }
    return target;
  },
  tempo: {
    waiting: 0.6,
    drowsy: 0.3,
    sorry: 0,
    asleep: 0,
    happy: 1.5,
    surprised: 1.5,
    dizzy: 2.5,
  },
  motions: {
    jump: motion(1.2, (p) => {
      if (p < 0.15) {
        const s = Math.sin(((p / 0.15) * Math.PI) / 2);
        return { squashY: -0.15 * s, squashX: 0.12 * s, flex: -0.4 * s };
      }
      if (p < 0.65) {
        const q = (p - 0.15) / 0.5;
        const air = Math.sin(q * Math.PI);
        const release = smoothstep(0, 0.2, q);
        const long = (1 - air) * release * (1 - smoothstep(0.85, 1, q));
        return {
          hop: 16 * air,
          squashY: -0.15 * (1 - release) + 0.1 * long,
          squashX: 0.12 * (1 - release) - 0.07 * long,
          flex: -0.4 * (1 - release) + 0.8 * long,
          gazeY: -0.3 * air,
        };
      }
      return splash((p - 0.65) / 0.35, 1);
    }),
    bounce: motion(BOUNCE_SECONDS, (p) => bounceAt(p * BOUNCE_SECONDS)),
    wiggle: motion(1.1, (p) => {
      const fade = smoothstep(0, 0.08, p) * (1 - p) ** 1.5;
      const ripple = Math.sin(p * TAU * 4) * fade;
      return {
        squashX: 0.07 * ripple,
        squashY: -0.07 * ripple,
        flex: 0.6 * Math.sin(p * TAU * 4 - 1) * fade,
        roll: 0.06 * wobble(p, 2),
      };
    }),
    poke: motion(0.8, (p, params) => {
      const decay = (1 - p) ** 2;
      const jelly = Math.cos(p * TAU * 3) * decay;
      return {
        squashY: -0.16 * jelly,
        squashX: 0.12 * jelly,
        flex: -0.7 * Math.cos(p * TAU * 3 - 0.8) * decay,
        ...pokeRecoil(p, params),
      };
    }),
    settle: motion(0.6, (p) => {
      const dip = arch(p, 0, 0.4);
      const rebound = p > 0.4 ? Math.sin(((p - 0.4) / 0.6) * TAU) * (1 - p) : 0;
      return {
        squashY: -0.08 * dip + 0.05 * rebound,
        squashX: 0.07 * dip - 0.04 * rebound,
        flex: -0.3 * dip + 0.2 * rebound,
        ...settleBlink(p),
      };
    }),
    slump: motion(1, (p) => {
      const sag = Math.sin(p * Math.PI) * (1 - p);
      return { squashY: -0.14 * sag, squashX: 0.11 * sag, flex: -0.7 * sag };
    }),
    wake: motion(0.9, (p) => {
      if (p >= 0.5) return { ...splash((p - 0.5) / 0.5, 0.4), ...wakeEyes(p) };
      const up = arch(p, 0, 0.5);
      return { hop: 7 * up, squashY: 0.08 * up, flex: 0.7 * up, ...wakeEyes(p) };
    }),
  },
  moods: {
    waiting: whenLively((shared, t) => ({
      ...shared,
      flex: 0.3 * window((t % 8) / 8, 0, 0.88, 0.88, 1),
    })),
    happy: whenLively((shared, t) => {
      const { air, land } = happyCycle(t);
      return { ...shared, flex: 0.4 * air - 0.8 * land };
    }),
    love: whenLively((shared, t) => ({ ...shared, flex: -0.3 - 0.1 * Math.sin(t * 2.2) })),
    surprised: (shared, t) => ({
      ...shared,
      flex: 0.8 * surprisedPulse(t) - 0.6 * arch(t, 0.45, 0.8),
    }),
    sorry: { flex: -0.4, squashY: 0.93, squashX: 1.06 },
    dizzy: (shared, t) => ({ ...shared, flex: 0.35 * Math.sin(t * 6.4) }),
    drowsy: (shared) => ({ ...shared, flex: -0.4 * drowsyDroop(shared) }),
    asleep: { flex: -0.5, squashY: 0.95, squashX: 1.04 },
  },
  springs: {
    squash: [300, 11],
    flex: [160, 9],
  },
});
