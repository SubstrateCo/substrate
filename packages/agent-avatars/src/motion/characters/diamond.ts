import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil, wakeEyes } from "../gestures/gestures.ts";
import { clamp01, easeOutCubic, smoothstep, TAU, wobble } from "../math.ts";
import { happyCycle } from "../moods.ts";
import { defineCharacter, livelyPivot, motion, pivotOnPoint, spinThen, whenLively } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

const pivot = lazy(() => BODY_RADIUS * bodyGeometry("diamond").bottom);
const points = lazy(() => profile((angle) => Math.max(0, Math.cos(4 * angle)) ** 6));
const onPoint = (roll: number) => pivotOnPoint(roll, pivot());
const rock = (p: number, lean: number, cycles: number) => onPoint(lean * wobble(p, cycles, 2));

const happyLean = livelyPivot(onPoint, {
  roll: (_shared, t) => {
    const { phase, side } = happyCycle(t);
    return 0.1 * side * Math.sin(Math.PI * phase);
  },
});
const sorryLean = livelyPivot(onPoint, { roll: () => 0.1 });

export const diamond = defineCharacter({
  outline(base, { flex }, out) {
    if (flex === 0) return base;
    const pts = points();
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const r = base[i] ?? 0;
      target[i] = flex >= 0 ? r + flex * 0.08 * (pts[i] ?? 0) : r - flex * 0.55 * (0.86 - r);
    }
    return target;
  },
  springs: {
    // Roll and x share one spring so a mood's lean and its pivot move together and the point stays put.
    rollX: [200, 17],
    yaw: [140, 12],
    squash: [500, 40],
    flex: [300, 22],
  },
  motions: {
    spin: motion(1.6, (p) => {
      if (p < 0.12) {
        const w = Math.sin(((p / 0.12) * Math.PI) / 2);
        return { yaw: -0.3 * w, flex: 0.5 * w };
      }
      const u = (p - 0.12) / 0.88;
      const sway = 4 * smoothstep(0.3, 1, u) * (1 - u);
      const phase = u * TAU * 3.5;
      return {
        yaw: -0.3 + (2 * TAU + 0.3) * easeOutCubic(u),
        flex: 0.5 * (1 - u) ** 2,
        pitch: 0.12 * Math.cos(phase) * sway,
        ...onPoint(0.14 * Math.sin(phase) * sway),
      };
    }),
    spinBounce: spinThen({
      spin: 0.7,
      after: 0.9,
      spinDelta: (u) => ({ yaw: TAU * easeOutCubic(u), flex: 0.5 * Math.sin(Math.PI * u) }),
      follow: (s) => {
        if (s < 0.4) {
          const up = Math.sin((Math.PI * s) / 0.4);
          return { yaw: TAU, hop: 7 * up, flex: 0.6 * up };
        }
        return { yaw: TAU, ...rock((s - 0.4) / 0.5, 0.12, 1.5) };
      },
    }),
    spinDizzy: spinThen({
      spin: 0.8,
      after: 1.4,
      // Two turns speeding up, then one slowing down at the same speed where they meet.
      spinDelta: (u) => ({ yaw: 2 * TAU * u ** 2 }),
      follow: (s, phase) => {
        const q = clamp01(phase);
        const sway = smoothstep(0, 0.25, q) * (1 - q) ** 1.5;
        const spinPhase = 7 * s + 5 * s * s;
        return {
          yaw: 2 * TAU + TAU * easeOutCubic(clamp01(s / 0.6)),
          pitch: 0.15 * Math.cos(spinPhase) * sway,
          ...onPoint(0.28 * Math.sin(spinPhase) * sway),
          openL: 1 - sway * (0.45 + 0.15 * Math.sin(21 * s)),
          openR: 1 - sway * (0.45 + 0.15 * Math.sin(21 * s + 1)),
        };
      },
    }),
    wiggle: motion(1, (p) => rock(p, 0.18, 2.5)),
    slump: motion(1.2, (p) => rock(p, 0.6, 1.25)),
    wake: motion(0.8, (p) => {
      const eyes = wakeEyes(p);
      if (p < 0.45) {
        const up = Math.sin((Math.PI * p) / 0.45);
        return { ...eyes, hop: 8 * up, flex: 0.6 * up };
      }
      return { ...eyes, ...rock((p - 0.45) / 0.55, 0.1, 1.5) };
    }),
    poke: motion(0.7, (p, params) => ({
      ...rock(p, 0.22 * params.x, 1.5),
      ...pokeRecoil(p, params),
      flex: 0.7 * (1 - p) ** 3,
    })),
  },
  moods: {
    waiting: livelyPivot(onPoint, { roll: (_shared, t, noise) => noise.step(41, t, 2.4) * 0.035 }),
    happy: (shared, t, noise, level) =>
      happyLean(
        { ...shared, squashX: 1, squashY: 1, flex: ((shared.hop ?? 0) / 6) * 0.5 },
        t,
        noise,
        level,
      ),
    surprised: (shared, t) => ({
      ...shared,
      squashX: 1,
      squashY: 1,
      flex: 0.3 + 0.6 * Math.exp(-2 * t),
    }),
    focused: 0.35,
    sorry: (shared, t, noise, level) => sorryLean({ ...shared, flex: -0.6 }, t, noise, level),
    dizzy: livelyPivot(onPoint, { roll: (shared) => (shared.roll ?? 0) * 0.75, replace: true }),
    drowsy: livelyPivot(onPoint, { roll: (shared) => (shared.roll ?? 0) * 2.5 }),
    // Too sleepy to balance: lies down on a flat side (eighth turn).
    asleep: whenLively((shared) => ({ ...shared, roll: Math.PI / 4, hop: -4, flex: -0.3 })),
  },
});
