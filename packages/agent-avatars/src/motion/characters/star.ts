import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { bump, easeInOutSine, easeOutCubic, smoothstep, TAU, wobble } from "../math.ts";
import { drowsyDroop, loveBeat, surprisedPulse } from "../moods.ts";
import { ambient, defineCharacter, motion, whenLively, withFlex } from "./kit.ts";
import { lazy, lobeWave, outlineTarget, unitCircle } from "./profile.ts";

const starProfile = lazy(() => {
  const rest = bodyGeometry("star").radii;
  const valley = Math.min(...rest);
  const peak = Math.max(...rest);
  // 1 at the tips and 0 in the valleys so the valleys and face core never move.
  const tip = rest.map((r) => ((r - valley) / (peak - valley)) ** 1.5);
  const { cos, sin } = unitCircle();
  const x = rest.map((r, i) => r * (cos[i] ?? 0));
  const y = rest.map((r, i) => r * (sin[i] ?? 0));
  return { tip, cos, sin, x, y, standing: Math.max(...y) };
});

function lift(turn: number): number {
  const { x, y, standing } = starProfile();
  const cosTurn = Math.cos(turn);
  const sinTurn = Math.sin(turn);
  let lowest = standing;
  for (let i = 0; i < y.length; i++)
    lowest = Math.max(lowest, (y[i] ?? 0) * cosTurn + (x[i] ?? 0) * sinTurn);
  return (lowest - standing) * BODY_RADIUS;
}

export const star = defineCharacter({
  outline(base, { clock, flex }, scratch) {
    const { cos, sin, tip } = starProfile();
    const out = outlineTarget(base.length, scratch);
    const reach = (flex >= 0 ? 0.09 : 0.2) * flex;
    const phase = -Math.PI / 2 + (clock / 2.5) * TAU;
    const cosPhase = Math.cos(phase);
    const sinPhase = Math.sin(phase);
    for (let i = 0; i < base.length; i++)
      out[i] =
        (base[i] ?? 0) +
        (tip[i] ?? 0) * (reach + 0.05 * lobeWave(cos[i] ?? 0, sin[i] ?? 0, cosPhase, sinPhase));
    return out;
  },
  tempo: {
    waiting: 0.6,
    listening: 0.6,
    reading: 0.5,
    writing: 0.5,
    focused: 0.4,
    thinking: 0.7,
    sorry: 0.4,
    drowsy: 0.3,
    asleep: 0,
    happy: 1.6,
    love: 1.3,
    surprised: 2,
    dizzy: 2.4,
  },
  springs: {
    flex: [260, 14],
    hop: [520, 26],
    squash: [420, 14],
  },
  motions: {
    jump: withFlex("jump", (p) =>
      p < 0.18
        ? -0.5 * Math.sin(((p / 0.18) * Math.PI) / 2)
        : -0.5 + 1.4 * smoothstep(0.18, 0.4, p) - 0.9 * smoothstep(0.45, 0.8, p),
    ),
    wink: withFlex("wink", (p) => 0.6 * bump(p, 0.3, 0.08) * (1 - smoothstep(0.6, 0.8, p))),
    spin: withFlex("spin", (p) => 0.6 * Math.sin(p * Math.PI) ** 2),
    poke: withFlex("poke", (p) => -0.8 * Math.cos(p * TAU * 1.5) * (1 - p) ** 2),
    wiggle: motion(1, (p) => ({ roll: 0.1 * wobble(p, 2), flex: 0.6 * wobble(p, 5) })),
    swoop: motion(2, (p) => {
      if (p < 0.3) {
        const s = easeOutCubic(p / 0.3);
        const streak = Math.sin((p / 0.3) * Math.PI);
        return {
          x: 14 * s,
          hop: 7 * s,
          roll: 0.4 * streak,
          squashX: 0.14 * streak,
          squashY: -0.1 * streak,
          flex: 0.7 * streak,
          gazeX: 0.6 * streak,
        };
      }
      const q = easeInOutSine((p - 0.3) / 0.7);
      const drift = Math.sin(q * Math.PI);
      return { x: 14 * (1 - q), hop: 7 * (1 - q), roll: -0.12 * drift, gazeX: -0.4 * drift };
    }),
    flip: motion(2, (p) => {
      if (p < 0.72) {
        const steps = (p / 0.72) * 5;
        const step = Math.min(4, Math.floor(steps));
        const s = steps - step;
        const turned = (step + easeInOutSine(s)) / 5;
        const vault = Math.sin(s * Math.PI);
        return {
          roll: turned * TAU,
          x: 12 * turned,
          hop: lift(turned * TAU) + 2.5 * vault,
          flex: 0.25 * vault,
        };
      }
      const q = (p - 0.72) / 0.28;
      const skip = Math.sin(q * Math.PI);
      return {
        roll: TAU,
        x: 12 * (1 - easeInOutSine(q)),
        hop: 5 * skip,
        flex: 0.6 * skip,
        gazeX: -0.4 * skip,
      };
    }),
  },
  moods: {
    happy: (shared) => ({ ...shared, flex: 0.35 + 0.08 * (shared.hop ?? 0) }),
    love: whenLively((shared, t) => ({ ...shared, flex: 0.2 + 0.45 * loveBeat(t) }), 0.2),
    surprised: (shared, t) => ({ ...shared, flex: 0.3 + 0.6 * surprisedPulse(t) }),
    sorry: -0.5,
    drowsy: (shared) => ({ ...shared, flex: -0.45 * drowsyDroop(shared) }),
    asleep: -0.4,
  },
  ambient: {
    happy: ambient([4, 8], ["spinBounce", "flip", "wink", "wiggle"]),
  },
});
