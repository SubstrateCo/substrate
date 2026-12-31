import { BODY_RADIUS } from "../../geometry/bodies.ts";
import { pokeRecoil, wakeEyes } from "../gestures/gestures.ts";
import { bump, clamp01, smoothstep, TAU } from "../math.ts";
import { drowsyDroop } from "../moods.ts";
import { ambient, defineCharacter, pivotOnPoint, whenLively, withFlex } from "./kit.ts";
import { lazy, outlineTarget, profile } from "./profile.ts";

const QUARTER = Math.PI / 2;

/** Folded leaves (flex -1) draw their tips in by this much, in body radii, toward the face. */
const FOLD = 0.17;
/** Folding also lowers the notches a little; they stay above the face core. */
const FOLD_NOTCH = 0.02;
/** The lower leaves rest on the floor, so they fold, open and flutter less. */
const GROUNDED = 0.7;
/** Open leaves (flex 1) fill out at their shoulders; the tips are already at the limit. */
const OPEN = 0.06;
/** The flutter: each leaf grows and leans by this much at its tip and flanks. */
const GROW = 0.014;
const LEAN = 0.025;
/** Clock speeds of the four leaves, in radians per second, so no two move in step. */
const LEAF_SPEEDS = [1.9, 2.5, 2.1, 2.8];

// Per sample: its leaf, the shapes the leaves move in, and how free it is of the floor. Every
// shape but the fold is 0 at the notches, so the breeze and the opening never move a notch.
const leafIndex = (angle: number) => Math.round((angle - Math.PI / 4) / QUARTER);
const leafOffset = (angle: number) => angle - Math.PI / 4 - leafIndex(angle) * QUARTER;
const leafWeights = lazy(() => {
  const leaf = profile((angle) => ((leafIndex(angle) % 4) + 4) % 4);
  const free = profile((angle) => 1 - GROUNDED * Math.max(0, Math.sin(angle)) ** 2);
  const tip = profile((angle, i) => Math.cos(2 * leafOffset(angle)) ** 2 * (free[i] ?? 0));
  const flank = profile((angle, i) => Math.sin(4 * leafOffset(angle)) * (free[i] ?? 0));
  const shoulder = profile((angle, i) => Math.sin(4 * leafOffset(angle)) ** 4 * (free[i] ?? 0));
  const grow = Array.from<number>({ length: LEAF_SPEEDS.length });
  const lean = Array.from<number>({ length: LEAF_SPEEDS.length });
  return { leaf, free, tip, flank, shoulder, grow, lean };
});

export const clover = defineCharacter({
  outline(base, { clock, flex }, out) {
    if (clock === 0 && flex === 0) return base;
    const { leaf: leaves, free, tip, flank, shoulder, grow, lean } = leafWeights();
    const open = OPEN * Math.max(0, flex);
    const fold = Math.max(0, -flex);
    // All leaves start at rest, so a still avatar on a stopped clock shows the rest outline.
    for (let k = 0; k < LEAF_SPEEDS.length; k++) {
      const speed = LEAF_SPEEDS[k]!;
      grow[k] = clock === 0 ? 0 : GROW * Math.sin(speed * clock);
      lean[k] = clock === 0 ? 0 : LEAN * Math.sin(0.8 * speed * clock);
    }
    const target = outlineTarget(base.length, out);
    for (let i = 0; i < base.length; i++) {
      const leaf = leaves[i] ?? 0;
      target[i] =
        (base[i] ?? 0) +
        open * (shoulder[i] ?? 0) -
        fold * (FOLD * (tip[i] ?? 0) + FOLD_NOTCH * (free[i] ?? 0)) +
        (grow[leaf] ?? 0) * (tip[i] ?? 0) +
        (lean[leaf] ?? 0) * (flank[i] ?? 0);
    }
    return target;
  },
  // The breeze in the leaves: calm while it works, brisk when it is glad, still asleep.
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
    // A pinwheel: lifted clear of the floor, it whirls one turn in the wind and coasts to a stop.
    // Any quarter turn shows the same leaves, so only the face shows how far it went.
    spin: {
      duration: 1.4,
      delta: (p) => {
        const lift = smoothstep(0, 0.16, p) * (1 - smoothstep(0.84, 1, p));
        const turn = 1 - (1 - clamp01((p - 0.1) / 0.75)) ** 3;
        return { roll: turn * TAU, hop: 8 * lift, flex: 0.6 * lift };
      },
    },
    // The leaves close on the crouch, fling open in the air and ruffle as it lands.
    jump: withFlex(
      "jump",
      (p) => -0.6 * bump(p, 0.1, 0.06) + 0.8 * bump(p, 0.44, 0.13) - 0.3 * bump(p, 0.77, 0.05),
    ),
    // The leaves droop past the sorry pose, then lift a little to hold it.
    slump: withFlex("slump", (p) => -0.5 * Math.sin(p * Math.PI) * (1 - p)),
    // A gust: the plant leans with the wind, springs back past upright and settles.
    wiggle: {
      duration: 1.6,
      delta: (p) => ({
        ...pivotOnPoint(0.15 * Math.sin(TAU * 2.2 * p) * (1 - p) ** 1.5),
        flex: 0.35 * Math.sin(TAU * 4 * p) * (1 - p),
      }),
    },
    // Touched, the leaves flinch shut and the stem bows under the touched side, then both recover.
    poke: {
      duration: 0.9,
      delta: (p, params) => ({
        ...pivotOnPoint(0.22 * params.x * Math.sin(TAU * 1.75 * p) * (1 - p) ** 2),
        flex: -0.8 * smoothstep(0, 0.08, p) * (1 - smoothstep(0.25, 0.85, p)),
        ...pokeRecoil(p, params, { yaw: 0.3, pitch: 0.3 }),
      }),
    },
    // Morning: the folded leaves open past wide, then rest.
    wake: {
      duration: 1,
      delta: (p) => {
        const stretch = bump(p, 0.55, 0.15);
        return {
          flex: -0.9 * (1 - smoothstep(0, 0.6, p)) + 0.45 * stretch,
          hop: 3 * stretch,
          squashY: 0.05 * stretch,
          ...wakeEyes(p),
        };
      },
    },
  },
  moods: {
    listening: 0.2,
    focused: -0.2,
    happy: whenLively(
      (shared) => ({ ...shared, x: BODY_RADIUS * Math.sin(shared.roll ?? 0), flex: 0.7 }),
      0.7,
    ),
    love: whenLively(
      (shared) => ({ ...shared, x: BODY_RADIUS * Math.sin(shared.roll ?? 0), flex: 0.5 }),
      0.5,
    ),
    surprised: (shared, t) => ({ ...shared, flex: 0.4 + 0.6 * Math.exp(-3 * t) }),
    sorry: -0.65,
    // The leaves close as the head droops and open a little as it catches itself.
    drowsy: (shared) => ({ ...shared, flex: -0.2 - 0.6 * drowsyDroop(shared) }),
    asleep: -0.9,
  },
  // A glad clover spins like a pinwheel now and then.
  ambient: {
    happy: ambient([4, 8], ["spin", "wink"]),
  },
  // A light stem that springs back with a little overshoot, and leaves that do not squish.
  springs: {
    rollX: [100, 10],
    flex: [150, 12],
    squash: [420, 28],
  },
});
