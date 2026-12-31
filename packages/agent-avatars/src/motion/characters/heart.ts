import { MOODS, type AmbientLevel, type Mood } from "../../config/presets.ts";
import { bodyGeometry } from "../../geometry/bodies.ts";
import { MOTIONS, pokeRecoil, type MotionSpec } from "../gestures/gestures.ts";
import { bump, TAU } from "../math.ts";
import type { MoodPose } from "../pose.ts";
import type { BodyCharacter, MoodAdjust } from "./character.ts";
import { lazy, profile } from "./profile.ts";

// One beat is a lub and a softer dub. Like a real heart, the beat keeps its length and only
// the rest between beats changes with the rate. These times match the eyes of the shared
// `love` mood (period 1.1 s), so in love the body beats with the eyes.
const LUB_AT = 0.088;
const DUB_AT = 0.308;
const PULSE_WIDTH = 0.066;
const DUB = 0.6;
const pulse = (s: number) => bump(s, LUB_AT, PULSE_WIDTH) + DUB * bump(s, DUB_AT, PULSE_WIDTH);

/** Beats every `period` seconds from `t` = 0. With `skip`, every `skip`-th beat is missed. */
function heartbeat(t: number, period: number, skip = 0): number {
  const n = Math.floor(t / period);
  const missed = (k: number) => skip > 0 && k % skip === skip - 1;
  return (
    (missed(n) ? 0 : pulse(t - n * period)) + (missed(n + 1) ? 0 : pulse(t - (n + 1) * period))
  );
}

// The outline: flex above 0 fills the heart out, below 0 squeezes it toward the face core.
// The point carries no change, so the heart stays planted on its tip.
const core = lazy(() => bodyGeometry("heart").faceRadius ?? 0);
const CAP = 1.14;
const SWELL = 0.3;
const SQUEEZE = 0.35;
/** 1 at the notch, 0.5 at the sides, 0 at the point. */
const weight = lazy(() => profile((angle) => (1 - Math.sin(angle)) / 2));

/** How much of a beat shows as a uniform swell of the whole heart. */
const BEAT_SCALE = 0.05;

interface Rhythm {
  period: number;
  strength: number;
  skip?: number;
  /** The flex the heart holds between beats. */
  hold?: number;
}

const RHYTHMS: Record<Exclude<Mood, "surprised">, Rhythm> = {
  waiting: { period: 1.5, strength: 0.35 },
  listening: { period: 1.3, strength: 0.35 },
  thinking: { period: 1.3, strength: 0.35 },
  working: { period: 1, strength: 0.45 },
  searching: { period: 1.1, strength: 0.4 },
  reading: { period: 1.4, strength: 0.3 },
  writing: { period: 1.2, strength: 0.35 },
  focused: { period: 1.2, strength: 0.3 },
  happy: { period: 0.95, strength: 0.8 },
  love: { period: 1.1, strength: 1 },
  confused: { period: 1.3, strength: 0.45, skip: 3 },
  sorry: { period: 1.7, strength: 0.3, hold: -0.35 },
  dizzy: { period: 0.8, strength: 0.5 },
  drowsy: { period: 1.8, strength: 0.2 },
  asleep: { period: 2.4, strength: 0.1 },
};

/** A subtle avatar beats at half strength. One that does nothing unprompted does not beat. */
const BEAT_STRENGTH: Record<AmbientLevel, number> = { lively: 1, subtle: 0.5, off: 0 };

function beating(
  shared: Partial<MoodPose>,
  ambient: AmbientLevel,
  amount: number,
  hold = 0,
): Partial<MoodPose> {
  const beat = amount * BEAT_STRENGTH[ambient];
  return { ...shared, flex: hold + beat, scale: (shared.scale ?? 1) + beat * BEAT_SCALE };
}

const rhythm =
  ({ period, strength, skip, hold }: Rhythm): MoodAdjust =>
  (shared, t, _noise, ambient) =>
    beating(shared, ambient, heartbeat(t, period, skip) * strength, hold);

// Surprise: one hard thump, a missed beat, then a quick racing beat.
const SURPRISE_RACE_FROM = 1;
const surprised: MoodAdjust = (shared, t, _noise, ambient) => {
  const race = t < SURPRISE_RACE_FROM ? 0 : 0.6 * heartbeat(t - SURPRISE_RACE_FROM, 0.75);
  return beating(shared, ambient, bump(t, 0.1, 0.07) + race);
};

const moods: Partial<Record<Mood, MoodAdjust>> = { surprised };
for (const mood of MOODS) if (mood !== "surprised") moods[mood] = rhythm(RHYTHMS[mood]);

/** A shared motion with the heart's flex and roll added. */
const extended = (name: keyof typeof MOTIONS, extra: MotionSpec["delta"]): MotionSpec => ({
  duration: MOTIONS[name].duration,
  delta: (p, params) => ({ ...MOTIONS[name].delta(p, params), ...extra(p, params) }),
});

export const heart: BodyCharacter = {
  outline(base, { flex }) {
    if (flex === 0) return base;
    const coreRadius = core();
    const weights = weight();
    // oxlint-disable-next-line unicorn/no-new-array -- Each slot is written below; avoid a separate fill pass.
    const out = new Array<number>(base.length);
    for (let i = 0; i < base.length; i++) {
      const r = base[i] ?? 0;
      const room = flex > 0 ? SWELL * Math.max(0, CAP - r) : SQUEEZE * (r - coreRadius);
      out[i] = r + flex * (weights[i] ?? 0) * room;
    }
    return out;
  },
  // Flex and scale spring like the eyes' size, so the body's beat stays in phase with them.
  // Roll is looser: a heart on its point teeters before it finds its balance.
  springs: {
    flex: { stiffness: 300, damping: 20 },
    scale: { stiffness: 300, damping: 20 },
    roll: { stiffness: 90, damping: 9 },
  },
  moods,
  motions: {
    // Crouch squeezes the heart; it thumps as it leaves the floor and again as it lands.
    jump: extended("jump", (p) => ({
      flex:
        -0.4 * Math.sin(Math.min(1, p / 0.18) * Math.PI) +
        0.8 * bump(p, 0.24, 0.05) +
        0.6 * bump(p, 0.74, 0.05),
    })),
    // Each landing on the point pumps a beat.
    bounce: extended("bounce", (p, params) => ({
      flex: -(MOTIONS.bounce.delta(p, params).squashY ?? 0) * 8 * (1 - p),
    })),
    // A flutter: quick shallow beats while the heart rocks on its point.
    wiggle: {
      duration: 1,
      delta: (p) => {
        const fade = 1 - p;
        return {
          flex: 0.5 * (1 - Math.cos(p * TAU * 6)) * 0.5 * fade,
          roll: 0.12 * Math.sin(p * TAU * 2) * fade,
          scale: 0.02 * (1 - Math.cos(p * TAU * 6)) * 0.5 * fade,
        };
      },
    },
    // A poke makes the heart skip: it is squeezed, holds, then restarts with a hard lub-dub.
    poke: {
      duration: 0.9,
      delta: (p, params) => {
        const squeeze = Math.sin(Math.min(1, p / 0.3) * Math.PI);
        return {
          flex: -0.8 * squeeze + 0.8 * bump(p, 0.58, 0.05) + 0.45 * bump(p, 0.76, 0.05),
          squashY: -0.06 * squeeze,
          squashX: 0.04 * squeeze,
          ...pokeRecoil(p, params),
        };
      },
    },
    // Coming to rest, the heart teeters once on its point.
    settle: extended("settle", (p) => ({ roll: 0.04 * Math.sin(p * TAU) * (1 - p) })),
    // It deflates and tips to one side.
    slump: extended("slump", (p) => {
      const sag = Math.sin(p * Math.PI);
      return { flex: -0.8 * sag, roll: 0.12 * sag };
    }),
    // Waking, the heart starts with one strong beat.
    wake: extended("wake", (p) => ({
      flex: 0.9 * bump(p, 0.15, 0.06) + 0.5 * bump(p, 0.36, 0.06),
    })),
  },
};
