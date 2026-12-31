import { settleBlink, wakeEyes } from "../gestures/gestures.ts";
import { arch, bump, ring, shortAngle, smoothstep, TAU, window, wobble } from "../math.ts";
import { ambient, defineCharacter, motion, spinThen, whenLively } from "./kit.ts";
import { lazy, profile, scaledOutline } from "./profile.ts";

const near = (angle: number, center: number, width: number) =>
  bump(shortAngle(angle - center), 0, width);

// Lower flanks widen and the point draws up; top corners already sit at the outline limit.
const brace = lazy(() =>
  profile(
    (a) =>
      0.06 * (near(a, Math.PI / 9, 0.55) + near(a, Math.PI - Math.PI / 9, 0.55)) -
      0.05 * near(a, Math.PI / 2, 0.4),
  ),
);

function plant(u: number, size = 1) {
  const impact = arch(u, 0, 0.3);
  return {
    squashY: -0.06 * impact * size,
    squashX: 0.04 * impact * size,
    flex: (0.6 * window(u, 0, 0.1, 0.35, 1) + 0.25 * ring(u, 5, 6)) * size,
  };
}

const crouch = (s: number) => ({ squashY: -0.07 * s, squashX: 0.05 * s, flex: 0.4 * s });
const lift = (q: number, height: number) => height * 4 * q * (1 - q);

export const shield = defineCharacter({
  // Cap combined mood + motion flex so the outline stays within 10% of rest.
  outline: scaledOutline(brace, { cap: 1.5 }),
  springs: {
    squash: [520, 40],
    roll: [160, 22],
    x: [150, 22],
    hop: [600, 40],
    flex: [320, 32],
  },
  motions: {
    poke: motion(0.6, (p, { x, y }) => {
      const block = window(p, 0, 0.12, 0.4, 0.9);
      const hum = ring(p, 5, 5);
      return {
        x: x * 3 * block,
        yaw: x * 0.25 * block,
        pitch: y * 0.2 * block,
        squashX: 0.04 * block,
        squashY: -0.04 * block,
        flex: 0.5 * block + 0.45 * hum,
        roll: 0.015 * hum,
        eyeKind: p < 0.5 ? "squeeze" : undefined,
      };
    }),
    jump: motion(1, (p) => {
      if (p < 0.15) return crouch(Math.sin(((p / 0.15) * Math.PI) / 2));
      if (p < 0.65) {
        const q = (p - 0.15) / 0.5;
        return {
          hop: lift(q, 12),
          ...crouch(1 - smoothstep(0, 0.2, q)),
          gazeY: -0.25 * Math.sin(q * Math.PI),
        };
      }
      return plant((p - 0.65) / 0.35);
    }),
    bounce: motion(1.2, (p) => {
      if (p < 0.35) return { hop: lift(p / 0.35, 7) };
      if (p < 0.55) return plant((p - 0.35) / 0.2, 0.7);
      if (p < 0.75) return { hop: lift((p - 0.55) / 0.2, 3) };
      return plant((p - 0.75) / 0.25, 0.4);
    }),
    wiggle: motion(1, (p) => ({ roll: 0.14 * wobble(p, 2) })),
    spinBounce: spinThen({
      spin: 0.8,
      after: 0.8,
      hop: 5,
      follow: (_s, phase) => plant(phase, 0.8),
    }),
    settle: motion(0.5, (p) => ({ ...plant(p, 0.6), ...settleBlink(p) })),
    wake: motion(0.8, (p) => {
      const up = window(p, 0, 0.15, 0.45, 1);
      return {
        hop: 3 * up,
        squashY: 0.06 * up,
        squashX: -0.03 * up,
        flex: 0.5 * up,
        ...wakeEyes(p),
      };
    }),
    slump: motion(0.9, (p) => {
      const sag = Math.sin(p * Math.PI);
      return { roll: 0.06 * sag, flex: -0.4 * sag, squashY: -0.04 * sag * (1 - p) };
    }),
  },
  moods: {
    waiting: (shared) => ({
      ...shared,
      roll: (shared.roll ?? 0) * 0.5,
      squashY: 1.015,
      squashX: 0.99,
    }),
    focused: 0.25,
    sorry: -0.5,
    happy: whenLively(
      (shared, t) => ({
        ...shared,
        hop: (3 + 1.2 * Math.sin((t * TAU) / 2.4)) * smoothstep(0, 0.6, t),
        squashY: 1.04,
        squashX: 0.98,
        roll: 0.03 * Math.sin((t * TAU) / 3.8),
        flex: 0.4,
      }),
      0.3,
    ),
    love: whenLively(
      (shared, t) => ({
        ...shared,
        hop: 2 + 0.6 * Math.sin(t * 1.4),
        roll: (shared.roll ?? 0) * 0.3,
        flex: 0.24,
      }),
      0.24,
    ),
    surprised: whenLively((shared, t) => {
      const rise = smoothstep(0, 0.12, t);
      return {
        ...shared,
        hop: 5 * rise * (1 - smoothstep(0.5, 1.4, t)),
        squashY: 1 + 0.06 * rise,
        squashX: 1 - 0.03 * rise,
        flex: rise * (0.4 + 0.5 * (1 - smoothstep(0.3, 1.2, t))),
      };
    }, 0.4),
    dizzy: whenLively((shared, t) => ({ ...shared, roll: 0.24 * Math.sin(t * 2.2), x: 0 })),
  },
  ambient: {
    waiting: ambient([7, 13], ["lookAround", "lookAround", "nod"], ["swoop"]),
  },
});
