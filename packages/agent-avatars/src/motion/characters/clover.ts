import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { pokeRecoil, wakeEyes } from "../gestures/gestures.ts";
import { bump, clamp01, easeOutCubic, smoothstep, TAU, window, wobble } from "../math.ts";
import { drowsyDroop } from "../moods.ts";
import { ambient, defineCharacter, motion, pivotOnPoint, whenLively, withFlex } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

const QUARTER = Math.PI / 2;
const LEAF_SPEEDS = [1.9, 2.5, 2.1, 2.8];

// Every shape except fold is 0 at the notches, so breeze and opening never move a notch.
const leafIndex = (angle: number) => Math.round((angle - Math.PI / 4) / QUARTER);
const leafOffset = (angle: number) => angle - Math.PI / 4 - leafIndex(angle) * QUARTER;
const leafWeights = lazy(() => {
  const leaf = profile((angle) => ((leafIndex(angle) % 4) + 4) % 4);
  const free = profile((angle) => 1 - 0.7 * Math.max(0, Math.sin(angle)) ** 2);
  const tip = profile((angle, i) => Math.cos(2 * leafOffset(angle)) ** 2 * (free[i] ?? 0));
  const flank = profile((angle, i) => Math.sin(4 * leafOffset(angle)) * (free[i] ?? 0));
  const shoulder = profile((angle, i) => Math.sin(4 * leafOffset(angle)) ** 4 * (free[i] ?? 0));
  const grow = Array.from<number>({ length: LEAF_SPEEDS.length });
  const lean = Array.from<number>({ length: LEAF_SPEEDS.length });
  return { leaf, free, tip, flank, shoulder, grow, lean };
});

const swayMood = (flex: number) =>
  whenLively((shared) => ({ ...shared, x: BODY_RADIUS * Math.sin(shared.roll ?? 0), flex }), flex);

export const clover = defineCharacter({
  outline(base, { clock, flex }, out) {
    if (clock === 0 && flex === 0) return base;
    const { leaf: leaves, free, tip, flank, shoulder, grow, lean } = leafWeights();
    const open = 0.06 * Math.max(0, flex);
    const fold = Math.max(0, -flex);
    for (let k = 0; k < LEAF_SPEEDS.length; k++) {
      const speed = LEAF_SPEEDS[k]!;
      grow[k] = 0.014 * Math.sin(speed * clock);
      lean[k] = 0.025 * Math.sin(0.8 * speed * clock);
    }
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const leaf = leaves[i] ?? 0;
      target[i] =
        (base[i] ?? 0) +
        open * (shoulder[i] ?? 0) -
        fold * (0.17 * (tip[i] ?? 0) + 0.02 * (free[i] ?? 0)) +
        (grow[leaf] ?? 0) * (tip[i] ?? 0) +
        (lean[leaf] ?? 0) * (flank[i] ?? 0);
    }
    return target;
  },
  tempo: {
    listening: 0.7,
    reading: 0.5,
    writing: 0.6,
    focused: 0.4,
    happy: 1.8,
    love: 1.3,
    surprised: 2,
    dizzy: 2.5,
    sorry: 0.4,
    drowsy: 0.3,
    asleep: 0,
  },
  motions: {
    spin: motion(1.4, (p) => {
      const lift = window(p, 0, 0.16, 0.84, 1);
      return {
        roll: easeOutCubic(clamp01((p - 0.1) / 0.75)) * TAU,
        hop: 8 * lift,
        flex: 0.6 * lift,
      };
    }),
    jump: withFlex(
      "jump",
      (p) => -0.6 * bump(p, 0.1, 0.06) + 0.8 * bump(p, 0.44, 0.13) - 0.3 * bump(p, 0.77, 0.05),
    ),
    slump: withFlex("slump", (p) => -0.5 * Math.sin(p * Math.PI) * (1 - p)),
    wiggle: motion(1.6, (p) => ({
      ...pivotOnPoint(0.15 * wobble(p, 2.2, 1.5)),
      flex: 0.35 * wobble(p, 4),
    })),
    poke: motion(0.9, (p, params) => ({
      ...pivotOnPoint(0.22 * params.x * wobble(p, 1.75, 2)),
      flex: -0.8 * window(p, 0, 0.08, 0.25, 0.85),
      ...pokeRecoil(p, params, { yaw: 0.3, pitch: 0.3 }),
    })),
    wake: motion(1, (p) => {
      const stretch = bump(p, 0.55, 0.15);
      return {
        flex: -0.9 * (1 - smoothstep(0, 0.6, p)) + 0.45 * stretch,
        hop: 3 * stretch,
        squashY: 0.05 * stretch,
        ...wakeEyes(p),
      };
    }),
  },
  moods: {
    listening: 0.2,
    focused: -0.2,
    happy: swayMood(0.7),
    love: swayMood(0.5),
    surprised: (shared, t) => ({ ...shared, flex: 0.4 + 0.6 * Math.exp(-3 * t) }),
    sorry: -0.65,
    drowsy: (shared) => ({ ...shared, flex: -0.2 - 0.6 * drowsyDroop(shared) }),
    asleep: -0.9,
  },
  ambient: {
    happy: ambient([4, 8], ["spin", "wink"]),
  },
  springs: {
    rollX: [100, 10],
    flex: [150, 12],
    squash: [420, 28],
  },
});
