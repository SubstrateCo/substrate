import { pokeRecoil } from "../gestures/gestures.ts";
import { arch, clamp01, smoothstep01, TAU, wobble } from "../math.ts";
import { loveBeat } from "../moods.ts";
import { defineCharacter, motion, rigid, scaleSquash, stiffMotion } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

const TEETH = 8;
const TOOTH = TAU / TEETH;
/** Seconds per tooth at tempo 1; fastest moment stays inside the outline step limit. */
export const TICK_SECONDS = 3;
const RIGID = 0.3;

const toothWave = lazy(() => ({
  cos: profile((angle) => Math.cos(TEETH * (angle + Math.PI / 2))),
  sin: profile((angle) => Math.sin(TEETH * (angle + Math.PI / 2))),
}));

function turnAt(clock: number): number {
  const teeth = clock / TICK_SECONDS;
  const whole = Math.floor(teeth);
  const u = teeth - whole;
  // Slow start, one tooth of travel, ~7% overshoot settling back.
  return (whole + u - Math.sin(TAU * u) / TAU + 0.8 * Math.sin(Math.PI * u) ** 2 * u ** 4) * TOOTH;
}

const click = (x: number) => {
  const s = clamp01(x) - 1;
  return 1 + 2.4 * s ** 3 + 1.4 * s ** 2;
};

const press = (s: number) => ({ squashY: -0.05 * s, squashX: 0.035 * s });

export const gear = defineCharacter({
  outline(base, { clock, flex }, scratch) {
    const { cos, sin } = toothWave();
    const out = outlineTarget(base.length, scratch);
    const phase = TEETH * (turnAt(clock) + 0.18 * flex);
    const cosPhase = 1.6 * Math.cos(phase);
    const sinPhase = 1.6 * Math.sin(phase);
    for (let i = 0; i < out.length; i++) {
      const tooth = clamp01(0.5 + (cos[i] ?? 0) * cosPhase + (sin[i] ?? 0) * sinPhase);
      out[i] = 0.8 + 0.2 * tooth;
    }
    return out;
  },
  tempo: {
    asleep: 0,
    drowsy: 0.1,
    waiting: 0.25,
    listening: 0.3,
    reading: 0.4,
    writing: 0.6,
    focused: 0.6,
    sorry: 0.15,
    thinking: 1,
    working: 1.2,
    searching: 1.4,
    love: 1.6,
    happy: 3,
    dizzy: 4,
    // A jammed gear stops dead; a confused one runs backwards.
    surprised: 0,
    confused: -0.5,
  },
  motions: {
    spin: motion(1.1, (p) => {
      const steps = clamp01(p) * TEETH;
      const whole = Math.min(TEETH - 1, Math.floor(steps));
      const arc = Math.sin(p * Math.PI);
      return {
        yaw: (whole + smoothstep01((steps - whole) / 0.7)) * TOOTH,
        hop: 2 * arc,
        flex: arc,
      };
    }),
    nod: motion(0.9, (p) => {
      const down =
        (click(p / 0.14) + click((p - 0.25) / 0.14)) * (1 - smoothstep01((p - 0.6) / 0.38));
      return { pitch: 0.14 * down, gazeY: 0.1 * down, flex: 0.45 * down };
    }),
    jump: motion(1, (p) => {
      if (p < 0.12) return press(Math.sin(((p / 0.12) * Math.PI) / 2));
      if (p < 0.62) {
        const phase = (p - 0.12) / 0.5;
        const arc = Math.sin(phase * Math.PI);
        return {
          hop: 60 * phase * (1 - phase),
          ...press(1 - smoothstep01(phase / 0.15)),
          gazeY: -0.3 * arc,
          flex: 0.6 * arc,
        };
      }
      const after = (p - 0.62) / 0.38;
      const clank = arch(after, 0, 0.3);
      const jolt = arch(after, 0, 0.2);
      return { hop: 1.2 * clank, squashY: -0.04 * jolt, squashX: 0.03 * jolt, flex: -0.3 * clank };
    }),
    wiggle: motion(1, (p) => {
      const swing = wobble(p, 3, 1.5);
      return { roll: 0.2 * swing, flex: 0.7 * swing };
    }),
    poke: motion(0.7, (p, params) => {
      const decay = (1 - p) ** 2;
      return {
        ...press(Math.cos(p * TAU * 3.5) * decay),
        flex: -Math.sign(params.x || 1) * 0.8 * Math.sin(p * TAU * 3.5) * decay,
        ...pokeRecoil(p, params, { yaw: 0.35, pitch: 0.3, squeeze: 0.35 }),
      };
    }),
    bounce: stiffMotion("bounce", RIGID),
    settle: stiffMotion("settle", RIGID),
    slump: stiffMotion("slump", RIGID),
  },
  moods: {
    happy: rigid(RIGID),
    sorry: rigid(RIGID),
    surprised: (shared, t) => ({ ...scaleSquash(shared, RIGID), flex: t < 0.4 ? -0.8 : 0 }),
    love: (shared, t) => ({ ...shared, flex: 0.5 * loveBeat(t) }),
  },
  springs: {
    squash: [600, 40],
    roll: [220, 26],
    scale: [400, 34],
    flex: [320, 30],
  },
});
