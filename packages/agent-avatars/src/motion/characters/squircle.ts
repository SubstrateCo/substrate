import { BODY_RADIUS, bodyGeometry } from "../../geometry/bodies.ts";
import { pokeRecoil, settleBlink } from "../gestures/gestures.ts";
import { bump, clamp01, easeInOutCubic, smoothstep01, TAU } from "../math.ts";
import { HAPPY_PERIOD } from "../moods.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import {
  defineCharacter,
  livelyPivot,
  peekMotion,
  spinThen,
  totalSeconds,
  whenLively,
} from "./kit.ts";
import { lazy, radiusAt } from "./profile.ts";

// A soft block. It has no outline of its own: its rest corners already reach 1.2 body radii,
// above the 1.15 outline limit. It moves as a heavy cushion instead: it tips onto a corner
// with that corner kept on the floor, and it always thuds back down flat.

const QUARTER = Math.PI / 2;
const STEP = Math.PI / 360;

/**
 * For each tip angle from flat to a quarter turn: how far the centre rises (`lift`) and moves
 * sideways (`slide`), in body radii, when the block rolls onto its corner without slipping.
 */
const rollingTable = lazy(() => {
  const radii = bodyGeometry("squircle").radii;
  const edge: { x: number; y: number; s: number }[] = [];
  for (let i = 0, s = 0; i <= 720; i++) {
    const a = QUARTER * (1 - i / 720);
    const r = radiusAt(radii, a);
    const point = { x: r * Math.cos(a), y: r * Math.sin(a), s };
    const last = edge.at(-1);
    if (last) point.s = s += Math.hypot(point.x - last.x, point.y - last.y);
    edge.push(point);
  }
  return Array.from({ length: 181 }, (_, k) => {
    const sin = Math.sin(k * STEP);
    const cos = Math.cos(k * STEP);
    let contact = edge[0]!;
    for (const point of edge)
      if (point.x * sin + point.y * cos > contact.x * sin + contact.y * cos) contact = point;
    return {
      lift: contact.x * sin + contact.y * cos - 1,
      slide: contact.s - (contact.x * cos - contact.y * sin),
    };
  });
});

function rolling(angle: number) {
  const table = rollingTable();
  const at = Math.min(Math.abs(angle), QUARTER) / STEP;
  const k = Math.min(179, Math.floor(at));
  const f = at - k;
  const a = table[k]!;
  const b = table[k + 1]!;
  return { lift: a.lift + (b.lift - a.lift) * f, slide: a.slide + (b.slide - a.slide) * f };
}

/** The block tipped onto a bottom corner, with that corner kept on the floor. */
function tip(angle: number): PoseDelta {
  const { lift, slide } = rolling(angle);
  return { roll: angle, hop: lift * BODY_RADIUS, x: Math.sign(angle) * slide * BODY_RADIUS };
}

/** A flat landing: the block squats wide for a moment. */
const thud = (size: number): PoseDelta => ({ squashY: -size, squashX: size * 0.7 });

// Rocks on alternate corners. A rocking block rocks faster as it rocks smaller.
const ROCKS = [
  { angle: 0.22, seconds: 0.36 },
  { angle: -0.12, seconds: 0.27 },
  { angle: 0.06, seconds: 0.2 },
  { angle: -0.025, seconds: 0.15 },
];
const ROCK_SECONDS = totalSeconds(ROCKS);
const THUD_PER_RADIAN = 0.32;
const THUD_WIDTH = 0.045;

function rockAt(seconds: number, side: number): PoseDelta {
  let start = 0;
  let impact = 0;
  let pose: PoseDelta = {};
  for (const { angle, seconds: length } of ROCKS) {
    const t = seconds - start;
    if (t >= 0 && t < length) pose = tip(angle * side * Math.sin((t / length) * Math.PI));
    start += length;
    impact += Math.abs(angle * side) * THUD_PER_RADIAN * bump(seconds, start, THUD_WIDTH);
  }
  return { ...pose, ...thud(impact) };
}

// Heavy bounces: low, few, and each one lands flat after a small tilt in the air.
const BOUNCES = [
  { height: 13, tilt: 0.1, seconds: 0.46 },
  { height: 5, tilt: -0.05, seconds: 0.3 },
  { height: 1.6, tilt: 0.02, seconds: 0.18 },
];
const BOUNCE_SECONDS = totalSeconds(BOUNCES);

function bounceAt(seconds: number, scale = 1): PoseDelta {
  let start = 0;
  let impact = 0;
  let pose: PoseDelta = {};
  for (const { height, tilt, seconds: length } of BOUNCES) {
    const phase = (seconds - start) / length;
    if (phase >= 0 && phase < 1)
      pose = {
        hop: 4 * height * scale * phase * (1 - phase),
        roll: tilt * Math.sin(phase * Math.PI),
      };
    start += length;
    impact += (0.09 * scale * height * bump(seconds, start, THUD_WIDTH)) / 13;
  }
  return { ...pose, ...thud(impact) };
}

// The spin: it stands up on one corner, twirls on that point, and drops back flat.
// It stays in place: rolling onto the corner would carry it a whole radius sideways.
const CORNER = Math.PI / 4;
const RISE_SECONDS = 0.35;
const TWIRL_SECONDS = 0.8;
const FALL_SECONDS = 0.2;
const SPIN_SECONDS = 1.6;
const FLIP_SECONDS = 0.7;

function onCorner(p: number): PoseDelta {
  const t = p * SPIN_SECONDS;
  const twirl = (t - RISE_SECONDS) / TWIRL_SECONDS;
  const fall = clamp01((twirl - 1) * (TWIRL_SECONDS / FALL_SECONDS));
  const angle = CORNER * smoothstep01(t / RISE_SECONDS) * (1 - fall * fall);
  const landing = RISE_SECONDS + TWIRL_SECONDS + FALL_SECONDS;
  return {
    roll: angle,
    hop: rolling(angle).lift * BODY_RADIUS,
    yaw: TAU * easeInOutCubic(clamp01(twirl)),
    ...thud(0.08 * bump(t, landing, THUD_WIDTH)),
  };
}

export const squircle: BodyCharacter = defineCharacter({
  springs: {
    roll: [140, 20],
    squash: [460, 26],
  },
  motions: {
    wiggle: { duration: ROCK_SECONDS, delta: (p) => rockAt(p * ROCK_SECONDS, 1) },
    bounce: { duration: BOUNCE_SECONDS, delta: (p) => bounceAt(p * BOUNCE_SECONDS) },
    spin: { duration: SPIN_SECONDS, delta: onCorner },
    // It twirls in the air turned up on a corner, then lands square and bounces heavily.
    spinBounce: spinThen({
      spin: FLIP_SECONDS,
      after: BOUNCE_SECONDS,
      spinDelta: (u) => {
        const air = Math.sin(u * Math.PI);
        return { roll: CORNER * air, hop: 12 * air, yaw: TAU * easeInOutCubic(u) };
      },
      follow: (s) => bounceAt(s, 0.6),
    }),
    // It leans out on its corner to look round.
    peek: peekMotion((e) => tip(-0.3 * e)),
    poke: {
      duration: 0.7,
      delta: (p, params) => {
        const press = Math.cos(p * TAU * 1.5) * (1 - p) ** 2;
        const rock = rockAt(p * ROCK_SECONDS, Math.max(-1, Math.min(1, params.x)) * 0.8);
        return {
          ...rock,
          squashY: (rock.squashY ?? 0) - 0.1 * press,
          squashX: (rock.squashX ?? 0) + 0.07 * press,
          ...pokeRecoil(p, params),
        };
      },
    },
    settle: {
      duration: 0.5,
      delta: (p) => {
        const t = p * 0.5;
        return {
          hop: t < 0.2 ? Math.sin((t / 0.2) * Math.PI) * 1.5 : 0,
          ...thud(0.07 * bump(t, 0.22, THUD_WIDTH)),
          ...settleBlink(p),
        };
      },
    },
  },
  moods: {
    happy: whenLively((shared, t) => {
      // Each hop tilts in the air, to alternate sides, and lands flat.
      const phase = (t % HAPPY_PERIOD) / HAPPY_PERIOD;
      const side = Math.floor(t / HAPPY_PERIOD) % 2 === 0 ? 1 : -1;
      const air = phase < 0.55 ? Math.sin((phase / 0.55) * Math.PI) : 0;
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
    // The block leans its head by balancing on one corner.
    confused: livelyPivot(tip, { replace: true }),
    // It teeters from corner to corner instead of swaying round its middle.
    dizzy: livelyPivot(tip, { roll: (_shared, t) => Math.sin(t * 3.2) * 0.2, replace: true }),
    // A cushion sinks a little under its own weight.
    asleep: { squashY: 0.96, squashX: 1.03 },
  },
});
