import { bodyGeometry } from "../../geometry/bodies.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";
import { radiusAt } from "./profile.ts";

// A soft block. It has no outline of its own: its rest corners already reach 1.2 body radii,
// above the 1.15 outline limit. It moves as a heavy cushion instead: it tips onto a corner
// with that corner kept on the floor, and it always thuds back down flat.

const TAU = Math.PI * 2;
const QUARTER = Math.PI / 2;
const STEP = Math.PI / 360;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

/**
 * For each tip angle from flat to a quarter turn: how far the centre rises (`lift`) and moves
 * sideways (`slide`), in body radii, when the block rolls onto its corner without slipping.
 */
const ROLLING = (() => {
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
})();

function rolling(angle: number) {
  const at = Math.min(Math.abs(angle), QUARTER) / STEP;
  const k = Math.min(179, Math.floor(at));
  const f = at - k;
  const a = ROLLING[k]!;
  const b = ROLLING[k + 1]!;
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
const ROCK_SECONDS = ROCKS.reduce((sum, r) => sum + r.seconds, 0);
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
const BOUNCE_SECONDS = BOUNCES.reduce((sum, b) => sum + b.seconds, 0);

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
  const fall = Math.min(1, Math.max(0, (twirl - 1) * (TWIRL_SECONDS / FALL_SECONDS)));
  const angle = CORNER * smooth(t / RISE_SECONDS) * (1 - fall * fall);
  const landing = RISE_SECONDS + TWIRL_SECONDS + FALL_SECONDS;
  return {
    roll: angle,
    hop: rolling(angle).lift * BODY_RADIUS,
    yaw: TAU * easeInOutCubic(Math.min(1, Math.max(0, twirl))),
    ...thud(0.08 * bump(t, landing, THUD_WIDTH)),
  };
}

const motions: BodyCharacter["motions"] = {
  wiggle: { duration: ROCK_SECONDS, delta: (p) => rockAt(p * ROCK_SECONDS, 1) },
  bounce: { duration: BOUNCE_SECONDS, delta: (p) => bounceAt(p * BOUNCE_SECONDS) },
  spin: { duration: SPIN_SECONDS, delta: onCorner },
  spinBounce: {
    // It twirls in the air turned up on a corner, then lands square and bounces heavily.
    duration: FLIP_SECONDS + BOUNCE_SECONDS,
    delta: (p) => {
      const t = p * (FLIP_SECONDS + BOUNCE_SECONDS);
      if (t >= FLIP_SECONDS) return bounceAt(t - FLIP_SECONDS, 0.6);
      const air = Math.sin((t / FLIP_SECONDS) * Math.PI);
      return { roll: CORNER * air, hop: 12 * air, yaw: TAU * easeInOutCubic(t / FLIP_SECONDS) };
    },
  },
  peek: {
    duration: 1.8,
    delta: (p) => {
      // It leans out on its corner to look round.
      const e = smooth(p / 0.25) * (1 - smooth((p - 0.75) / 0.25));
      return { ...tip(-0.3 * e), yaw: -0.5 * e, gazeX: -0.7 * e };
    },
  },
  poke: {
    duration: 0.7,
    delta: (p, { x, y }) => {
      const decay = (1 - p) ** 2;
      const press = Math.cos(p * TAU * 1.5) * decay;
      const rock = rockAt(p * ROCK_SECONDS, Math.max(-1, Math.min(1, x)) * 0.8);
      return {
        ...rock,
        squashY: (rock.squashY ?? 0) - 0.1 * press,
        squashX: (rock.squashX ?? 0) + 0.07 * press,
        yaw: x * 0.45 * decay,
        pitch: y * 0.35 * decay,
        eyeKind: p < 0.4 ? "squeeze" : undefined,
      };
    },
  },
  settle: {
    duration: 0.5,
    delta: (p) => {
      const t = p * 0.5;
      const blink = 1 - 0.95 * bump(p, 0.3, 0.11);
      return {
        hop: t < 0.2 ? Math.sin((t / 0.2) * Math.PI) * 1.5 : 0,
        ...thud(0.07 * bump(t, 0.22, THUD_WIDTH)),
        openL: blink,
        openR: blink,
      };
    },
  },
};

export const squircle: BodyCharacter = {
  springs: {
    roll: { stiffness: 140, damping: 20 },
    squashX: { stiffness: 460, damping: 26 },
    squashY: { stiffness: 460, damping: 26 },
  },
  motions,
  moods: {
    happy(shared, t, _noise, ambient) {
      if (ambient !== "lively") return shared;
      // Each hop tilts in the air, to alternate sides, and lands flat.
      const phase = (t % 0.95) / 0.95;
      const side = Math.floor(t / 0.95) % 2 === 0 ? 1 : -1;
      const air = phase < 0.55 ? Math.sin((phase / 0.55) * Math.PI) : 0;
      return { ...shared, roll: side * 0.1 * air };
    },
    surprised(shared, t) {
      const landing = 0.08 * bump(t, 0.48, 0.07);
      return {
        ...shared,
        squashY: (shared.squashY ?? 1) - landing,
        squashX: (shared.squashX ?? 1) + landing * 0.7,
      };
    },
    confused(shared, _t, _noise, ambient) {
      // The block leans its head by balancing on one corner.
      if (ambient !== "lively") return shared;
      return { ...shared, ...tip(shared.roll ?? 0) };
    },
    dizzy(shared, t, _noise, ambient) {
      // It teeters from corner to corner instead of swaying round its middle.
      if (ambient !== "lively") return shared;
      return { ...shared, ...tip(Math.sin(t * 3.2) * 0.2) };
    },
    asleep(shared) {
      // A cushion sinks a little under its own weight.
      return { ...shared, squashY: 0.96, squashX: 1.03 };
    },
  },
};
