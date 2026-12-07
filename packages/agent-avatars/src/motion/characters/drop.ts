import { PROFILE_SAMPLES, profileAngle } from "../../geometry/bodies.ts";
import type { Motion, MotionSpec } from "../gestures/gestures.ts";
import type { PoseDelta } from "../pose.ts";
import type { BodyCharacter } from "./character.ts";

const TAU = Math.PI * 2;
const TIP = -Math.PI / 2;

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const bump = (p: number, center: number, width: number) => Math.exp(-(((p - center) / width) ** 2));

/** How far flex 1 lengthens the tip; flex -1 shortens it by as much. */
const TIP_STRETCH = 0.09;
/** How far flex 1 narrows the sides; flex -1 spreads them by as much. */
const SIDE_SPREAD = 0.06;
/** How far the light tip leans while the drop is stirred. Still water does not sway. */
const TIP_LEAN = 0.04;

// Per-sample weights. All fall to zero under the belly, where the eyes sit.
const offset = (index: number) => {
  const angle = profileAngle(index) - TIP;
  return Math.atan2(Math.sin(angle), Math.cos(angle));
};
const TIP_WEIGHT = Array.from({ length: PROFILE_SAMPLES }, (_, i) => bump(offset(i), 0, 0.45));
const SIDE_WEIGHT = Array.from(
  { length: PROFILE_SAMPLES },
  (_, i) => Math.cos(profileAngle(i)) ** 2,
);
// A tilted tip: one flank of the tip grows while the other shrinks.
const LEAN_WEIGHT = Array.from({ length: PROFILE_SAMPLES }, (_, i) => {
  const x = offset(i) / 0.5;
  return x * Math.exp(0.5 - 0.5 * x * x);
});

const sway = (clock: number) => 0.65 * Math.sin(clock * 1.3) + 0.35 * Math.sin(clock * 0.53 + 2);

/** A landing: the drop spreads wide, springs back past round, and settles. Starts and ends at 0. */
function splash(r: number, size: number): PoseDelta {
  const ripple = Math.sin(r * TAU * 1.5) * (1 - r) ** 2;
  return { squashY: -0.24 * size * ripple, squashX: 0.2 * size * ripple, flex: -size * ripple };
}

function jump(p: number): PoseDelta {
  if (p < 0.15) {
    const s = Math.sin(((p / 0.15) * Math.PI) / 2);
    return { squashY: -0.15 * s, squashX: 0.12 * s, flex: -0.4 * s };
  }
  if (p < 0.65) {
    const q = (p - 0.15) / 0.5;
    const air = Math.sin(q * Math.PI);
    const release = smoothstep(0, 0.2, q);
    // Fast near the ground it pulls long; at the top it falls round.
    const long = (1 - air) * release * (1 - smoothstep(0.85, 1, q));
    return {
      hop: 16 * air,
      squashY: -0.15 * (1 - release) + 0.1 * long,
      squashX: 0.12 * (1 - release) - 0.07 * long,
      flex: -0.4 * (1 - release) + 0.8 * long,
      gazeY: -0.3 * air,
    };
  }
  return splash((p - 0.65) / 0.35, 1);
}

const FIRST_HOP = 14;
const HOPS = [
  { height: FIRST_HOP, seconds: 0.5 },
  { height: 5, seconds: 0.3 },
];
const RIPPLE_SECONDS = 0.7;
const BOUNCE_SECONDS = HOPS.reduce((sum, hop) => sum + hop.seconds, RIPPLE_SECONDS);

/** Two hops, then the last landing ripples out instead of bouncing again. */
function bounce(p: number): PoseDelta {
  let t = p * BOUNCE_SECONDS;
  for (const [index, { height, seconds }] of HOPS.entries()) {
    if (t < seconds) {
      const phase = t / seconds;
      const k = height / FIRST_HOP;
      const takeoff = index > 0 ? bump(phase, 0, 0.12) : 0;
      const contact = takeoff + (index < HOPS.length - 1 ? bump(phase, 1, 0.12) : 0);
      return {
        hop: 4 * height * phase * (1 - phase),
        squashY: -0.2 * k * contact,
        squashX: 0.16 * k * contact,
        flex: k * (0.3 * Math.sin(phase * Math.PI) - 0.9 * contact),
      };
    }
    t -= seconds;
  }
  return splash(t / RIPPLE_SECONDS, 0.6);
}

const MOTIONS: Partial<Record<Motion, MotionSpec>> = {
  jump: { duration: 1.2, delta: jump },
  bounce: { duration: BOUNCE_SECONDS, delta: bounce },
  // A water-balloon jiggle: the body barely tips, the surface ripples, the tip lags behind.
  wiggle: {
    duration: 1.1,
    delta: (p) => {
      const fade = smoothstep(0, 0.08, p) * (1 - p) ** 1.5;
      const ripple = Math.sin(p * TAU * 4) * fade;
      return {
        squashX: 0.07 * ripple,
        squashY: -0.07 * ripple,
        flex: 0.6 * Math.sin(p * TAU * 4 - 1) * fade,
        roll: 0.06 * Math.sin(p * TAU * 2) * (1 - p),
      };
    },
  },
  poke: {
    duration: 0.8,
    delta: (p, { x, y }) => {
      const decay = (1 - p) ** 2;
      const jelly = Math.cos(p * TAU * 3) * decay;
      return {
        squashY: -0.16 * jelly,
        squashX: 0.12 * jelly,
        flex: -0.7 * Math.cos(p * TAU * 3 - 0.8) * decay,
        yaw: x * 0.45 * decay,
        pitch: y * 0.35 * decay,
        eyeKind: p < 0.4 ? "squeeze" : undefined,
      };
    },
  },
  // Every calm mood change lands as a small plop.
  settle: {
    duration: 0.6,
    delta: (p) => {
      const dip = Math.sin(clamp(p / 0.4, 0, 1) * Math.PI);
      const rebound = p > 0.4 ? Math.sin(((p - 0.4) / 0.6) * TAU) * (1 - p) : 0;
      const blink = 1 - 0.95 * bump(p, 0.3, 0.11);
      return {
        squashY: -0.08 * dip + 0.05 * rebound,
        squashX: 0.07 * dip - 0.04 * rebound,
        flex: -0.3 * dip + 0.2 * rebound,
        openL: blink,
        openR: blink,
      };
    },
  },
  // The weight sinks into the belly and spreads; the drop does not tip.
  slump: {
    duration: 1,
    delta: (p) => {
      const sag = Math.sin(p * Math.PI) * (1 - p);
      return { squashY: -0.14 * sag, squashX: 0.11 * sag, flex: -0.7 * sag };
    },
  },
  // It pulls up long, then drops back and wobbles round.
  wake: {
    duration: 0.9,
    delta: (p) => {
      const up = p < 0.5 ? Math.sin((p / 0.5) * Math.PI) : 0;
      const land = p >= 0.5 ? splash((p - 0.5) / 0.5, 0.4) : {};
      return {
        ...land,
        hop: up * 7,
        squashY: up * 0.08 + (land.squashY ?? 0),
        flex: up * 0.7 + (land.flex ?? 0),
        eyeScale: 0.3 * (1 - p),
        eyeOpen: 0.2 * (1 - p),
      };
    },
  },
};

const HAPPY_BEAT = 0.95;

export const drop: BodyCharacter = {
  outline(base, { clock, flex }) {
    const f = clamp(flex, -1, 1);
    // Only a stirred drop sways, so a calm one keeps its cached path.
    const lean = TIP_LEAN * Math.min(1, 2 * Math.abs(f)) * sway(clock);
    return base.map(
      (r, i) =>
        r *
        (1 +
          TIP_STRETCH * f * (TIP_WEIGHT[i] ?? 0) -
          SIDE_SPREAD * f * (SIDE_WEIGHT[i] ?? 0) +
          lean * (LEAN_WEIGHT[i] ?? 0)),
    );
  },
  tempo: {
    waiting: 0.6,
    drowsy: 0.3,
    sorry: 0,
    asleep: 0,
    happy: 1.5,
    surprised: 1.5,
    dizzy: 2.5,
  },
  motions: MOTIONS,
  moods: {
    // A drip gathers: the tip draws out over seconds, lets go, and springs round.
    waiting: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return shared;
      const cycle = (t % 8) / 8;
      const gather = cycle < 0.88 ? smoothstep(0, 0.88, cycle) : 1 - smoothstep(0.88, 1, cycle);
      return { ...shared, flex: 0.3 * gather };
    },
    happy: (shared, t, _noise, ambient) => {
      if (ambient !== "lively") return shared;
      const phase = (t % HAPPY_BEAT) / HAPPY_BEAT;
      const air = phase < 0.55 ? Math.sin((phase / 0.55) * Math.PI) : 0;
      const land = phase >= 0.55 && phase < 0.75 ? Math.sin(((phase - 0.55) / 0.2) * Math.PI) : 0;
      return { ...shared, flex: 0.4 * air - 0.8 * land };
    },
    // Plump and round with feeling.
    love: (shared, t, _noise, ambient) =>
      ambient === "lively" ? { ...shared, flex: -0.3 - 0.1 * Math.sin(t * 2.2) } : shared,
    // It shoots up long, then lands in a splat.
    surprised: (shared, t) => {
      const up = t < 0.45 ? Math.sin((t / 0.45) * Math.PI) : 0;
      const land = t >= 0.45 && t < 0.8 ? Math.sin(((t - 0.45) / 0.35) * Math.PI) : 0;
      return { ...shared, flex: 0.8 * up - 0.6 * land };
    },
    sorry: (shared) => ({ ...shared, flex: -0.4, squashY: 0.93, squashX: 1.06 }),
    dizzy: (shared, t) => ({ ...shared, flex: 0.35 * Math.sin(t * 6.4) }),
    drowsy: (shared, t) => {
      const p = (t % 3.6) / 3.6;
      const droop = p < 0.85 ? (p / 0.85) ** 2 : 1 - (p - 0.85) / 0.15;
      return { ...shared, flex: -0.4 * droop };
    },
    // Asleep it pools a little on the floor.
    asleep: (shared) => ({ ...shared, flex: -0.5, squashY: 0.95, squashX: 1.04 }),
  },
  // Water: the squash rings a little longer than the shared body, and the tip lags and wobbles.
  springs: {
    squashX: { stiffness: 300, damping: 11 },
    squashY: { stiffness: 300, damping: 11 },
    flex: { stiffness: 160, damping: 9 },
  },
};
