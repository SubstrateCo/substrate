import { MOODS, type AmbientLevel, type Mood } from "../../config/presets.ts";
import { bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil } from "../gestures/gestures.ts";
import { arch, bump, TAU, wobble } from "../math.ts";
import { HAPPY_PERIOD } from "../moods.ts";
import type { MoodAdjust } from "./character.ts";
import { defineCharacter, extendMotion, motion, withFlex } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

// Fixed lub-dub timing matching the shared `love` mood (1.1 s period) so body and eyes beat in phase.
const pulse = (s: number) => bump(s, 0.088, 0.066) + 0.6 * bump(s, 0.308, 0.066);

function heartbeat(t: number, period: number, skip = 0): number {
  const n = Math.floor(t / period);
  const beat = (k: number) => (skip > 0 && k % skip === skip - 1 ? 0 : pulse(t - k * period));
  return beat(n) + beat(n + 1);
}

const core = lazy(() => bodyGeometry("heart").faceRadius ?? 0);
// 1 at the notch, 0.5 at the sides, 0 at the tip so the point stays planted.
const weight = lazy(() => profile((angle) => (1 - Math.sin(angle)) / 2));

type Rhythm = readonly [period: number, strength: number, hold?: number, skip?: number];
const RHYTHMS: Record<Exclude<Mood, "surprised">, Rhythm> = {
  waiting: [1.5, 0.35],
  listening: [1.3, 0.35],
  thinking: [1.3, 0.35],
  working: [1, 0.45],
  searching: [1.1, 0.4],
  reading: [1.4, 0.3],
  writing: [1.2, 0.35],
  focused: [1.2, 0.3],
  happy: [HAPPY_PERIOD, 0.8],
  love: [1.1, 1],
  confused: [1.3, 0.45, 0, 3],
  sorry: [1.7, 0.3, -0.35],
  dizzy: [0.8, 0.5],
  drowsy: [1.8, 0.2],
  asleep: [2.4, 0.1],
};

const BEAT_STRENGTH: Record<AmbientLevel, number> = { lively: 1, subtle: 0.5, off: 0 };

const beatMood =
  (amount: (t: number) => number, hold = 0): MoodAdjust =>
  (shared, t, _noise, ambient) => {
    const beat = amount(t) * BEAT_STRENGTH[ambient];
    return { ...shared, flex: hold + beat, scale: (shared.scale ?? 1) + beat * 0.05 };
  };

const moods: Partial<Record<Mood, MoodAdjust>> = {
  // Surprise: one hard thump, a missed beat, then a racing pulse.
  surprised: beatMood((t) => bump(t, 0.1, 0.07) + (t < 1 ? 0 : 0.6 * heartbeat(t - 1, 0.75))),
};
for (const mood of MOODS) {
  if (mood === "surprised") continue;
  const [period, strength, hold, skip] = RHYTHMS[mood];
  moods[mood] = beatMood((t) => heartbeat(t, period, skip) * strength, hold);
}

export const heart = defineCharacter({
  outline(base, { flex }, scratch) {
    if (flex === 0) return base;
    const coreRadius = core();
    const weights = weight();
    const out = outlineTarget(base.length, scratch);
    for (let i = 0; i < base.length; i++) {
      const r = base[i] ?? 0;
      const room = flex > 0 ? 0.3 * Math.max(0, 1.14 - r) : 0.35 * (r - coreRadius);
      out[i] = r + flex * (weights[i] ?? 0) * room;
    }
    return out;
  },
  // Flex and scale match the eye-size spring so body beats stay in phase with love eyes.
  springs: {
    flex: [300, 20],
    scale: [300, 20],
    roll: [90, 9],
  },
  moods,
  motions: {
    jump: withFlex(
      "jump",
      (p) => -0.4 * arch(p, 0, 0.18) + 0.8 * bump(p, 0.24, 0.05) + 0.6 * bump(p, 0.74, 0.05),
    ),
    bounce: withFlex("bounce", (p, shared) => -(shared.squashY ?? 0) * 8 * (1 - p)),
    wiggle: motion(1, (p) => {
      const flutter = 0.5 * (1 - Math.cos(p * TAU * 6)) * (1 - p);
      return { flex: 0.5 * flutter, roll: 0.12 * wobble(p, 2), scale: 0.02 * flutter };
    }),
    poke: motion(0.9, (p, params) => {
      const squeeze = arch(p, 0, 0.3);
      return {
        flex: -0.8 * squeeze + 0.8 * bump(p, 0.58, 0.05) + 0.45 * bump(p, 0.76, 0.05),
        squashY: -0.06 * squeeze,
        squashX: 0.04 * squeeze,
        ...pokeRecoil(p, params),
      };
    }),
    settle: extendMotion("settle", (_shared, p) => ({ roll: 0.04 * wobble(p, 1) })),
    slump: extendMotion("slump", (_shared, p) => {
      const sag = Math.sin(p * Math.PI);
      return { flex: -0.8 * sag, roll: 0.12 * sag };
    }),
    wake: withFlex("wake", (p) => 0.9 * bump(p, 0.15, 0.06) + 0.5 * bump(p, 0.36, 0.06)),
  },
});
