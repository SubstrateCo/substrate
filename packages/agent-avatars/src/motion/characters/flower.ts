import { bodyGeometry } from "../../geometry/bodies.ts";
import { bump, clamp, clamp01, wobble } from "../math.ts";
import { drowsyDroop } from "../moods.ts";
import { defineCharacter, extendMotion, motion, withFlex } from "./kit.ts";
import { lazy, lobeWave, turned, unitCircle } from "./profile.ts";

// Only the petals outside the face core bloom or close.
const core = lazy(() => bodyGeometry("flower").faceRadius ?? 0);
const flare = (size: number) => (p: number) => size * Math.sin(Math.PI * p);

export const flower = defineCharacter({
  outline(base, { clock, flex }, out) {
    const f = clamp(flex, -1, 1);
    const length = 1 + f * (f > 0 ? 0.38 : 0.55);
    const gust = 0.8 * clock;
    const cosGust = Math.cos(gust);
    const sinGust = Math.sin(gust);
    const coreRadius = core();
    const { cos, sin } = unitCircle();
    const target = turned(base, 0.1 * clock, out);
    for (let i = 0; i < target.length; i++) {
      const lift = 1 + 0.1 * lobeWave(cos[i] ?? 0, sin[i] ?? 0, cosGust, sinGust);
      target[i] = coreRadius + (target[i]! - coreRadius) * length * lift;
    }
    return target;
  },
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
  springs: {
    flex: [90, 10],
    roll: [70, 9],
    x: [80, 12],
    hop: [300, 26],
  },
  motions: {
    spin: withFlex("spin", flare(1)),
    jump: extendMotion("jump", (shared, p) => ({
      hop: (shared.hop ?? 0) * 0.75,
      flex: -0.5 * bump(p, 0.12, 0.07) + 0.9 * bump(p, 0.45, 0.12) - 0.2 * bump(p, 0.78, 0.06),
    })),
    bounce: extendMotion("bounce", (shared) => ({
      hop: (shared.hop ?? 0) * 0.6,
      flex: 0.04 * (shared.hop ?? 0),
    })),
    wiggle: motion(1.2, (p) => ({
      roll: 0.12 * wobble(p, 2, 1.5),
      flex: 0.35 * wobble(p, 5, 1.5),
    })),
    settle: withFlex("settle", (p) => -0.3 * bump(p, 0.25, 0.12) + 0.15 * bump(p, 0.65, 0.12)),
    wake: withFlex("wake", flare(0.6)),
  },
  moods: {
    listening: 0.2,
    focused: -0.25,
    happy(shared, _t, _noise, level) {
      const hop = shared.hop ?? 0;
      const flex = 0.6 + (hop / 6) * 0.3;
      if (level !== "lively") return { ...shared, flex };
      return { ...shared, hop: hop * 0.5, roll: (shared.roll ?? 0) * 1.5, flex };
    },
    love: (shared) => ({
      ...shared,
      flex: clamp(0.7 + ((shared.eyeScale ?? 1.1) - 1.1) * 1.25, -1, 1),
    }),
    surprised: (shared, t) => ({
      ...shared,
      flex: 0.4 + 0.5 * (1 - clamp01((t - 0.4) / 1.2)),
    }),
    sorry: -0.6,
    dizzy: (shared, t) => ({ ...shared, flex: Math.sin(t * 3.2) * 0.35 }),
    drowsy: (shared) => ({ ...shared, flex: -0.2 - 0.5 * drowsyDroop(shared) }),
    asleep: -1,
  },
});
