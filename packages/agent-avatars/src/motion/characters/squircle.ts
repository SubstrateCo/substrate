import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { arch, bump, clamp, clamp01, easeInOutCubic, smoothstep01, TAU } from "../math.ts";
import { happyCycle } from "../moods.ts";
import {
  bounceSeries,
  defineCharacter,
  livelyPivot,
  motion,
  peekMotion,
  rockSeries,
  spinThen,
  totalSeconds,
  whenLively,
} from "./kit.ts";
import { lazy, radiusAt } from "./profile.ts";

// No outline deformation: rest corners already reach 1.2 radii (above the 1.15 limit).
const QUARTER = Math.PI / 2;
const STEP = Math.PI / 360;
const THUD_WIDTH = 0.045;

// Exact non-slip rolling lift & slide (in body radii) for tip angles 0..pi/2.
const rollingTable = lazy(() => {
  const { radii } = bodyGeometry("squircle");
  const edge: [x: number, y: number, s: number][] = [];
  for (let i = 0, s = 0; i <= 720; i++) {
    const a = QUARTER * (1 - i / 720);
    const r = radiusAt(radii, a);
    const x = r * Math.cos(a);
    const y = r * Math.sin(a);
    const last = edge.at(-1);
    if (last) s += Math.hypot(x - last[0], y - last[1]);
    edge.push([x, y, s]);
  }
  return Array.from({ length: 181 }, (_, k): [lift: number, slide: number] => {
    const sin = Math.sin(k * STEP);
    const cos = Math.cos(k * STEP);
    let best = edge[0]!;
    let depth = best[0] * sin + best[1] * cos;
    for (const p of edge) {
      const d = p[0] * sin + p[1] * cos;
      if (d > depth) {
        best = p;
        depth = d;
      }
    }
    return [depth - 1, best[2] - (best[0] * cos - best[1] * sin)];
  });
});

function rolling(angle: number) {
  const table = rollingTable();
  const at = Math.min(Math.abs(angle), QUARTER) / STEP;
  const k = Math.min(179, Math.floor(at));
  const f = at - k;
  const [al, as] = table[k]!;
  const [bl, bs] = table[k + 1]!;
  return { lift: al + (bl - al) * f, slide: as + (bs - as) * f };
}

function tip(angle: number) {
  const { lift, slide } = rolling(angle);
  return { roll: angle, hop: lift * BODY_RADIUS, x: Math.sign(angle) * slide * BODY_RADIUS };
}

const thud = (size: number) => ({ squashY: -size, squashX: size * 0.7 });

const ROCKS = [
  { angle: 0.22, seconds: 0.36 },
  { angle: -0.12, seconds: 0.27 },
  { angle: 0.06, seconds: 0.2 },
  { angle: -0.025, seconds: 0.15 },
];
const ROCK_SECONDS = totalSeconds(ROCKS);
const rockAt = rockSeries(ROCKS, tip, {
  width: THUD_WIDTH,
  delta: (impact) => thud(impact * 0.32),
});

const BOUNCES = [
  { height: 13, tilt: 0.1, seconds: 0.46 },
  { height: 5, tilt: -0.05, seconds: 0.3 },
  { height: 1.6, tilt: 0.02, seconds: 0.18 },
];
const BOUNCE_SECONDS = totalSeconds(BOUNCES);
const bounceAt = bounceSeries(BOUNCES, {
  air: ({ tilt }, { phase }) => ({ roll: tilt * Math.sin(phase * Math.PI) }),
  land: ({ height }, after, scale) => (0.09 * scale * height * bump(after, 0, THUD_WIDTH)) / 13,
  finish: thud,
});

const CORNER = Math.PI / 4;

export const squircle = defineCharacter({
  springs: {
    roll: [140, 20],
    squash: [460, 26],
  },
  motions: {
    wiggle: motion(ROCK_SECONDS, (p) => rockAt(p * ROCK_SECONDS)),
    bounce: motion(BOUNCE_SECONDS, (p) => bounceAt(p * BOUNCE_SECONDS)),
    // Spins in place on one corner (rolling onto it would carry it a full radius sideways).
    spin: motion(1.6, (p) => {
      const t = p * 1.6;
      const twirl = (t - 0.35) / 0.8;
      const fall = clamp01((twirl - 1) * 4);
      const angle = CORNER * smoothstep01(t / 0.35) * (1 - fall * fall);
      return {
        roll: angle,
        hop: rolling(angle).lift * BODY_RADIUS,
        yaw: TAU * easeInOutCubic(clamp01(twirl)),
        ...thud(0.08 * bump(t, 1.35, THUD_WIDTH)),
      };
    }),
    spinBounce: spinThen({
      spin: 0.7,
      after: BOUNCE_SECONDS,
      spinDelta: (u) => {
        const air = Math.sin(u * Math.PI);
        return { roll: CORNER * air, hop: 12 * air, yaw: TAU * easeInOutCubic(u) };
      },
      follow: (s) => bounceAt(s, 0.6),
    }),
    peek: peekMotion((e) => tip(-0.3 * e)),
    poke: motion(0.7, (p, params) => {
      const press = Math.cos(p * TAU * 1.5) * (1 - p) ** 2;
      const rock = rockAt(p * ROCK_SECONDS, clamp(params.x, -1, 1) * 0.8);
      return {
        ...rock,
        squashY: (rock.squashY ?? 0) - 0.1 * press,
        squashX: (rock.squashX ?? 0) + 0.07 * press,
        ...pokeRecoil(p, params),
      };
    }),
    settle: motion(0.5, (p) => ({
      hop: 1.5 * arch(p, 0, 0.4),
      ...thud(0.07 * bump(p * 0.5, 0.22, THUD_WIDTH)),
      ...settleBlink(p),
    })),
  },
  moods: {
    happy: whenLively((shared, t) => {
      const { air, side } = happyCycle(t);
      return { ...shared, roll: side * 0.1 * air };
    }),
    surprised(shared, t) {
      const landing = 0.08 * bump(t, 0.48, 0.07);
      return {
        ...shared,
        squashY: (shared.squashY ?? 1) - landing,
        squashX: (shared.squashX ?? 1) + landing * 0.7,
      };
    },
    confused: livelyPivot(tip, { replace: true }),
    dizzy: livelyPivot(tip, { roll: (_shared, t) => Math.sin(t * 3.2) * 0.2, replace: true }),
    asleep: { squashY: 0.96, squashX: 1.03 },
  },
});
