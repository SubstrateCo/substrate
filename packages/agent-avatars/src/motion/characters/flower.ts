import { bodyGeometry, PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import { MOTIONS, type Motion, type MotionSpec } from "../gestures/gestures.ts";
import type { MoodPose } from "../pose.ts";
import type { BodyCharacter, MoodAdjust, OutlineState } from "./character.ts";
import { radiusAt } from "./profile.ts";

const TAU = Math.PI * 2;

/** The petals grow out of the face core; only the part beyond it blooms or closes. */
const CORE = bodyGeometry("flower").faceRadius ?? 0;
/** Petal length at flex 1 and at flex -1, as a share of the rest length. */
const OPEN = 0.38;
const CLOSE = 0.55;
/** The ring of petals turns like a pinwheel around the steady face, in rad per clock second. */
const PINWHEEL = 0.1;
/** A gust of breeze travels round the petals and lifts two or three at a time. */
const BREEZE = 0.8;
const GUST = 0.1;

const ANGLES = Array.from({ length: PROFILE_SAMPLES }, (_, i) => profileAngle(i));
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/** Petal length for a flex: open to 1 + OPEN, closed to 1 - CLOSE. */
function bloom(flex: number): number {
  const f = clamp(flex, -1, 1);
  return 1 + f * (f > 0 ? OPEN : CLOSE);
}

function outline(base: readonly number[], { clock, flex }: OutlineState) {
  const length = bloom(flex);
  const turn = PINWHEEL * clock;
  const gust = BREEZE * clock;
  const out = Array.from<number>({ length: PROFILE_SAMPLES });
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    const angle = ANGLES[i] ?? 0;
    const lift = 1 + GUST * ((1 + Math.cos(angle - gust)) / 2) ** 4;
    out[i] = CORE + (radiusAt(base, angle - turn) - CORE) * length * lift;
  }
  return out;
}

/** A shared motion with the petals opening or closing over it. */
function blooming(name: Motion, flex: (p: number) => number, hop = 1): MotionSpec {
  const shared = MOTIONS[name];
  return {
    duration: shared.duration,
    delta: (p, params) => {
      const delta = shared.delta(p, params);
      return { ...delta, hop: (delta.hop ?? 0) * hop, flex: flex(p) };
    },
  };
}

const CENTRE = { x: 0, y: 0 };
const flare = (size: number) => (p: number) => size * Math.sin(Math.PI * p);

/** The shared mood with this bloom. */
const opened =
  (flex: (shared: Partial<MoodPose>, t: number) => number): MoodAdjust =>
  (shared, t) => ({ ...shared, flex: clamp(flex(shared, t), -1, 1) });

export const flower: BodyCharacter = {
  outline,
  // The clock carries the breeze and the pinwheel: still at night, whirling when dizzy.
  tempo: {
    waiting: 0.6,
    listening: 0.5,
    reading: 0.4,
    writing: 0.4,
    focused: 0.3,
    thinking: 0.8,
    searching: 1.2,
    happy: 2.2,
    love: 1.5,
    surprised: 1.5,
    sorry: 0.4,
    dizzy: 5,
    drowsy: 0.3,
    asleep: 0,
  },
  // Light petals that overshoot a little; a stem that sways and never lands hard.
  springs: {
    flex: { stiffness: 90, damping: 10 },
    roll: { stiffness: 70, damping: 9 },
    x: { stiffness: 80, damping: 12 },
    hop: { stiffness: 300, damping: 26 },
  },
  motions: {
    // Petals fly out as it twirls, like a skirt.
    spin: blooming("spin", flare(1)),
    // Petals fold in for the crouch and burst open at the top.
    jump: blooming(
      "jump",
      (p) => -0.5 * bump(p, 0.12, 0.07) + 0.9 * bump(p, 0.45, 0.12) - 0.2 * bump(p, 0.78, 0.06),
      0.75,
    ),
    // A soft bob on the stem; the petals open at each top.
    bounce: blooming("bounce", (p) => 0.04 * (MOTIONS.bounce.delta(p, CENTRE).hop ?? 0), 0.6),
    // A rustle: the stem sways and the petals flutter.
    wiggle: {
      duration: 1.2,
      delta: (p) => {
        const fade = (1 - p) ** 1.5;
        return {
          roll: Math.sin(p * TAU * 2) * 0.12 * fade,
          flex: Math.sin(p * TAU * 5) * 0.35 * fade,
        };
      },
    },
    settle: blooming("settle", (p) => -0.3 * bump(p, 0.25, 0.12) + 0.15 * bump(p, 0.65, 0.12)),
    // Opening in the morning.
    wake: blooming("wake", flare(0.6)),
  },
  moods: {
    listening: opened(() => 0.2),
    focused: opened(() => -0.25),
    happy(shared, _t, _noise, ambient) {
      const hop = shared.hop ?? 0;
      const flex = 0.6 + (hop / 6) * 0.3;
      if (ambient !== "lively") return { ...shared, flex };
      // Sways on its stem more than it hops.
      return { ...shared, hop: hop * 0.5, roll: (shared.roll ?? 0) * 1.5, flex };
    },
    // The bloom swells with each heartbeat of the eyes.
    love: opened((shared) => 0.7 + ((shared.eyeScale ?? 1.1) - 1.1) * 1.25),
    surprised: opened((_shared, t) => 0.4 + 0.5 * (1 - clamp((t - 0.4) / 1.2, 0, 1))),
    sorry: opened(() => -0.6),
    dizzy: opened((_shared, t) => Math.sin(t * 3.2) * 0.35),
    // Petals close as the eyes droop.
    drowsy: opened((shared) => -0.2 - 0.5 * (((shared.pitch ?? 0.05) - 0.05) / 0.22)),
    // Closed for the night.
    asleep: opened(() => -1),
  },
};
