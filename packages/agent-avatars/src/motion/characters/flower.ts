import { bodyGeometry } from "../../geometry/bodies.ts";
import { bump, clamp, TAU } from "../math.ts";
import { drowsyDroop } from "../moods.ts";
import type { OutlineState } from "./character.ts";
import { defineCharacter, extendMotion, withFlex } from "./kit.ts";
import { lazy, turned, unitCircle } from "./profile.ts";

/** The petals grow out of the face core; only the part beyond it blooms or closes. */
const core = lazy(() => bodyGeometry("flower").faceRadius ?? 0);
/** Petal length at flex 1 and at flex -1, as a share of the rest length. */
const OPEN = 0.38;
const CLOSE = 0.55;
/** The ring of petals turns like a pinwheel around the steady face, in rad per clock second. */
const PINWHEEL = 0.1;
/** A gust of breeze travels round the petals and lifts two or three at a time. */
const BREEZE = 0.8;
const GUST = 0.1;

/** Petal length for a flex: open to 1 + OPEN, closed to 1 - CLOSE. */
function bloom(flex: number): number {
  const f = clamp(flex, -1, 1);
  return 1 + f * (f > 0 ? OPEN : CLOSE);
}

function outline(base: readonly number[], { clock, flex }: OutlineState, out?: number[]) {
  const length = bloom(flex);
  const turn = PINWHEEL * clock;
  const gust = BREEZE * clock;
  const cosGust = Math.cos(gust);
  const sinGust = Math.sin(gust);
  const coreRadius = core();
  const { cos, sin } = unitCircle();
  const target = turned(base, turn, out);
  for (let i = 0; i < target.length; i++) {
    const half = (1 + (cos[i] ?? 0) * cosGust + (sin[i] ?? 0) * sinGust) * 0.5;
    const half2 = half * half;
    const lift = 1 + GUST * half2 * half2;
    target[i] = coreRadius + (target[i]! - coreRadius) * length * lift;
  }
  return target;
}

const flare = (size: number) => (p: number) => size * Math.sin(Math.PI * p);

export const flower = defineCharacter({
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
    flex: [90, 10],
    roll: [70, 9],
    x: [80, 12],
    hop: [300, 26],
  },
  motions: {
    // Petals fly out as it twirls, like a skirt.
    spin: withFlex("spin", flare(1)),
    // Petals fold in for the crouch and burst open at the top.
    jump: extendMotion("jump", (shared, p) => ({
      hop: (shared.hop ?? 0) * 0.75,
      flex: -0.5 * bump(p, 0.12, 0.07) + 0.9 * bump(p, 0.45, 0.12) - 0.2 * bump(p, 0.78, 0.06),
    })),
    // A soft bob on the stem; the petals open at each top.
    bounce: extendMotion("bounce", (shared) => ({
      hop: (shared.hop ?? 0) * 0.6,
      flex: 0.04 * (shared.hop ?? 0),
    })),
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
    settle: withFlex("settle", (p) => -0.3 * bump(p, 0.25, 0.12) + 0.15 * bump(p, 0.65, 0.12)),
    // Opening in the morning.
    wake: withFlex("wake", flare(0.6)),
  },
  moods: {
    listening: 0.2,
    focused: -0.25,
    happy(shared, _t, _noise, ambient) {
      const hop = shared.hop ?? 0;
      const flex = 0.6 + (hop / 6) * 0.3;
      if (ambient !== "lively") return { ...shared, flex };
      // Sways on its stem more than it hops.
      return { ...shared, hop: hop * 0.5, roll: (shared.roll ?? 0) * 1.5, flex };
    },
    // The bloom swells with each heartbeat of the eyes.
    love: (shared) => ({
      ...shared,
      flex: clamp(0.7 + ((shared.eyeScale ?? 1.1) - 1.1) * 1.25, -1, 1),
    }),
    surprised: (shared, t) => ({ ...shared, flex: 0.4 + 0.5 * (1 - clamp((t - 0.4) / 1.2, 0, 1)) }),
    sorry: -0.6,
    dizzy: (shared, t) => ({ ...shared, flex: Math.sin(t * 3.2) * 0.35 }),
    // Petals close as the eyes droop.
    drowsy: (shared) => ({ ...shared, flex: -0.2 - 0.5 * drowsyDroop(shared) }),
    // Closed for the night.
    asleep: -1,
  },
});
