import { hashSeed, seededRandom } from "../config/generate.ts";
import type { AmbientLevel, AvatarBody, EyeStyle, Mood, World } from "../config/presets.ts";
import { PROFILE_SAMPLES, bodyGeometry, bodyRadii } from "../geometry/bodies.ts";
import { radialPath } from "../geometry/path.ts";
import { Attention } from "./behaviors/attention.ts";
import { Blinking } from "./behaviors/blinking.ts";
import { Breathing } from "./behaviors/breathing.ts";
import type { BodyCharacter } from "./characters/character.ts";
import { CHARACTERS } from "./characters/registry.ts";
import {
  BODY_RADIUS,
  buildFrame,
  createEyeFrameCache,
  type EyeFrameCache,
  type Frame,
} from "./frame/frame.ts";
import {
  ambientDelay,
  isSubtle,
  pickAmbient,
  transitionMotion,
  type Kick,
} from "./gestures/choreography.ts";
import { MOTIONS, type Motion, type MotionParams, type MotionSpec } from "./gestures/gestures.ts";
import { clamp01, shortAngle, smoothstepUnclamped, TAU } from "./math.ts";
import { MOOD_TARGETS } from "./moods.ts";
import { createNoise, type Noise } from "./noise.ts";
import {
  NEUTRAL_POSE,
  POSE_KEYS,
  type EyeKind,
  type MoodPose,
  type Pose,
  type PoseDelta,
} from "./pose.ts";
import { SpaceMotion } from "./space-motion.ts";
import { Spring, type SpringConfig } from "./spring.ts";

export interface ControllerInput {
  mood: Mood;
  body: AvatarBody;
  eyes: EyeStyle;
  world: World;
  ambient: AmbientLevel;
  sleepAfter: number;
  drowsyFor: number;
  speaking: boolean;
  level: number | null;
}

export interface Environment {
  lastActivity: number;
  look: { x: number; y: number } | null;
}

type SleepPhase = "awake" | "drowsy" | "asleep";

type SimulatedPoseKey = Exclude<keyof Pose, "blush">;

const SIMULATED_POSE_KEYS = POSE_KEYS.filter((key): key is SimulatedPoseKey => key !== "blush");

function simulatedPoseRecord<T>(value: (key: SimulatedPoseKey) => T): Record<SimulatedPoseKey, T> {
  return {
    gazeX: value("gazeX"),
    gazeY: value("gazeY"),
    yaw: value("yaw"),
    pitch: value("pitch"),
    roll: value("roll"),
    x: value("x"),
    hop: value("hop"),
    z: value("z"),
    squashX: value("squashX"),
    squashY: value("squashY"),
    scale: value("scale"),
    eyeOpen: value("eyeOpen"),
    eyeScale: value("eyeScale"),
    eyeScaleL: value("eyeScaleL"),
    eyeScaleR: value("eyeScaleR"),
    lidInner: value("lidInner"),
    lidOuter: value("lidOuter"),
    flex: value("flex"),
  };
}

const SPRINGS: Record<SimulatedPoseKey, SpringConfig> = {
  gazeX: { stiffness: 260, damping: 26 },
  gazeY: { stiffness: 260, damping: 26 },
  yaw: { stiffness: 120, damping: 16 },
  pitch: { stiffness: 120, damping: 16 },
  roll: { stiffness: 110, damping: 13 },
  x: { stiffness: 120, damping: 16 },
  hop: { stiffness: 600, damping: 34 },
  z: { stiffness: 60, damping: 11 },
  squashX: { stiffness: 380, damping: 15 },
  squashY: { stiffness: 380, damping: 15 },
  scale: { stiffness: 200, damping: 20 },
  eyeOpen: { stiffness: 400, damping: 36 },
  eyeScale: { stiffness: 300, damping: 20 },
  eyeScaleL: { stiffness: 300, damping: 20 },
  eyeScaleR: { stiffness: 300, damping: 20 },
  lidInner: { stiffness: 220, damping: 28 },
  lidOuter: { stiffness: 220, damping: 28 },
  flex: { stiffness: 200, damping: 20 },
};

const POKES_FOR_DIZZY = 4;
const POKE_WINDOW_MS = 2500;
const STROKE_FLIPS = 4;
const STROKE_WINDOW_MS = 1200;
const MORPH_DELAY_MS = 330;
const restingPaths = new Map<AvatarBody, string>();
const MOTION_BLEND_MS = 400;
const MOTION_ENTRY_MS = 80;
const MOTION_KEYS = [...SIMULATED_POSE_KEYS, "openL", "openR"] as const;
const SPACE_DAMPED_MOODS = new Set<Mood>(["happy", "love", "surprised", "dizzy"]);
const SPACE_KEYS = ["x", "hop", "z", "yaw", "pitch", "roll"] as const;
const REST_DELTA: PoseDelta = {};
const motionRest = (key: (typeof MOTION_KEYS)[number]) =>
  key === "openL" || key === "openR" ? 1 : 0;
const angular = (key: (typeof MOTION_KEYS)[number]) =>
  key === "yaw" || key === "pitch" || key === "roll";
const motionVelocity = (key: (typeof MOTION_KEYS)[number], difference: number, elapsed: number) => {
  let limit = 6;
  if (key === "squashX" || key === "squashY" || key === "scale") limit = 3;
  else if (key === "hop" || key === "x") limit = 160;
  else if (key === "yaw") limit = 50;
  else if (angular(key) || key === "openL" || key === "openR") limit = 20;
  else if (key === "gazeX" || key === "gazeY") limit = 10;
  // Piecewise curve jumps are not momentum. Do not amplify them with a long residual.
  const velocity = difference / elapsed;
  return Math.abs(velocity) <= limit ? velocity : 0;
};

const turnsAway = (name: Motion) =>
  name === "lookAround" || name === "spinDizzy" || !isSubtle({ motion: name });

interface ActiveMotion {
  name: Motion;
  spec: MotionSpec;
  start: number;
  params: MotionParams;
  requested: boolean;
  residual: PoseDelta;
  velocity: PoseDelta;
  blendMs: number;
}

interface Reaction {
  mood: Mood;
  start: number;
  until: number;
}

interface EyeSwap {
  current: EyeKind;
  next: EyeKind | null;
  start: number;
  duration: number;
  from: number;
  value: number;
}

export class AvatarController {
  private input: ControllerInput;
  private readonly noise: Noise;
  private readonly random: () => number;
  private readonly attention: Attention;
  private readonly breathing: Breathing;
  private readonly breathStrength = new Spring(1, { stiffness: 30, damping: 12 });
  private readonly springs: Record<SimulatedPoseKey, Spring>;
  private mood: Mood;
  private moodStart: number;
  private particleKey: string | null = null;
  private particleStart = 0;
  private sleep: SleepPhase = "awake";
  private motion: ActiveMotion | null = null;
  private displayedDelta: PoseDelta = REST_DELTA;
  private displayedVelocity: PoseDelta | null = null;
  private displayedAt: number | null = null;
  private reaction: Reaction | null = null;
  private pokes: number[] = [];
  private hover: { x: number; y: number } | null = null;
  private stroke = { lastX: 0, direction: 0, flips: new Array<number>() };
  private readonly blinking: Blinking;
  private eyeSwap: EyeSwap;
  private morph: {
    from: readonly number[] | null;
    to: AvatarBody;
    progress: Spring;
    startAt: number;
  };
  private nextAmbient: number;
  private readonly seed: number;
  private readonly spaceStart: number;
  private readonly spacePhase: number;
  private readonly spaceInitialAmbient: AmbientLevel;
  private space: SpaceMotion | null = null;
  private readonly spaceStrength = new Spring(1, { stiffness: 60, damping: 18 });
  private lastFrame: number | null = null;
  private cachedBody: string | null = null;
  private morphRadii: number[] | null = null;
  private readonly blobOffset: number;
  private timeOffset = 0;
  private pausedAt: number | null = null;
  private rendered: Frame | null = null;
  private waitingPose: Record<SimulatedPoseKey, number> | null = null;
  private waitingPoseValid = false;
  private waitingSlot = -1;
  private semanticDirty = false;
  private character: BodyCharacter;
  private bodyClock = 0;
  private readonly tempo: Spring;
  private drawnOutline = { clock: Number.NaN, flex: Number.NaN };
  private readonly eyeCache: EyeFrameCache = createEyeFrameCache();

  constructor(seed: number, input: ControllerInput, now: number) {
    this.seed = seed;
    this.input = input;
    this.noise = createNoise(seed % 997);
    this.random = seededRandom(seed);
    this.attention = new Attention(seededRandom(hashSeed(`${seed}:attention`)));
    this.breathing = new Breathing(seededRandom(hashSeed(`${seed}:breathing`)), now);
    this.character = CHARACTERS[input.body];
    this.springs = simulatedPoseRecord(
      (key) => new Spring(NEUTRAL_POSE[key], this.character.springs?.[key] ?? SPRINGS[key]),
    );
    this.mood = input.mood;
    this.tempo = new Spring(this.clockSpeed(), { stiffness: 20, damping: 9 });
    this.moodStart = now;
    this.blinking = new Blinking(
      seededRandom(hashSeed(`${seed}:blinking`)),
      now,
      800 + this.random() * 2500,
    );
    this.blobOffset = this.random() * 100;
    this.spaceStart = now;
    this.spacePhase = this.random() * TAU;
    this.spaceInitialAmbient = input.ambient;
    this.nextAmbient = now + ambientDelay(input.mood, this.random, this.character.ambient) * 1000;
    this.eyeSwap = { current: "open", next: null, start: now, duration: 110, from: 1, value: 1 };
    const progress = new Spring(1, { stiffness: 300, damping: 35 });
    this.morph = { from: null, to: input.body, progress, startAt: now };
  }

  get currentMood(): Mood {
    return this.mood;
  }

  /**
   * How fast the body's own clock runs. It stays stopped for a body without a tempo, for an
   * avatar that does nothing unprompted, and for a quiet avatar that only waits: most avatars
   * on a page are those, and a stopped clock keeps the drawn outline.
   */
  private clockSpeed(): number {
    const { ambient } = this.input;
    const tempo = this.character.tempo;
    const quietWait = ambient === "subtle" && this.mood === "waiting";
    if (!tempo || ambient === "off" || quietWait) return 0;
    return tempo[this.mood] ?? 1;
  }

  private animationTime(wallNow: number): number {
    return this.pausedAt ?? wallNow - this.timeOffset;
  }

  update(input: ControllerInput, wallNow: number): void {
    const now = this.animationTime(wallNow);
    const appearanceChanged =
      input.body !== this.input.body ||
      input.eyes !== this.input.eyes ||
      input.world !== this.input.world;
    const behaviorChanged = input.mood !== this.input.mood || input.ambient !== this.input.ambient;
    this.semanticDirty ||= appearanceChanged || behaviorChanged;
    if (this.pausedAt !== null && input.mood !== this.input.mood) this.reaction = null;
    if (input.body !== this.morph.to) {
      this.morph.from = [...this.currentRadii(now / 1000)];
      this.morph.to = input.body;
      this.morph.progress.settle(0);
      this.morph.startAt = now + MORPH_DELAY_MS;
      this.character = CHARACTERS[input.body];
      for (const key of SIMULATED_POSE_KEYS)
        this.springs[key].configure(this.character.springs?.[key] ?? SPRINGS[key]);
      if (this.pausedAt === null) this.playAuto("turnAround", now);
    }
    if (input.mood !== this.input.mood && this.pausedAt === null) {
      const transition = transitionMotion(this.mood, input.mood, input.ambient);
      if (transition) this.playAuto(transition, now);
    }
    this.input = input;
  }

  play(name: Motion, wallNow: number, params: MotionParams = { x: 0, y: 0 }): void {
    // Motion-disabled commands are not queued for a later resume.
    if (this.pausedAt !== null) return;
    this.playRequested(name, this.animationTime(wallNow), params);
  }

  private playRequested(name: Motion, now: number, params: MotionParams): void {
    this.attention.interact(now);
    this.startMotion(name, now, params, true);
  }

  private playAuto(name: Motion, now: number): void {
    if (this.motion?.requested) return;
    if ((this.attention.active || this.input.world === "space") && turnsAway(name)) return;
    this.startMotion(name, now, { x: 0, y: 0 }, false);
  }

  private startMotion(name: Motion, now: number, params: MotionParams, requested: boolean): void {
    const spec = this.character.motions?.[name] ?? MOTIONS[name];
    const incoming = this.motionDelta(name, spec, 0, params, requested);
    const next = this.motionDelta(name, spec, 0.001 / spec.duration, params, requested);
    const age = this.displayedAt === null ? Infinity : Math.max(0, now - this.displayedAt);
    const fresh = MOTION_KEYS.every(
      (key) =>
        Math.abs((this.displayedDelta[key] ?? motionRest(key)) - motionRest(key)) < 1e-6 &&
        (age > 50 || Math.abs(this.displayedVelocity?.[key] ?? 0) < 1e-6),
    );
    const residual: PoseDelta = {};
    const velocity: PoseDelta = {};
    for (const key of MOTION_KEYS) {
      const rest = motionRest(key);
      const outgoingVelocity = age <= 50 ? (this.displayedVelocity?.[key] ?? 0) : 0;
      const outgoing =
        (this.displayedDelta[key] ?? rest) + (outgoingVelocity * Math.min(age, 50)) / 1000;
      let difference = outgoing - (incoming[key] ?? rest);
      let incomingStep = (next[key] ?? rest) - (incoming[key] ?? rest);
      if (angular(key)) {
        difference = shortAngle(difference);
        incomingStep = shortAngle(incomingStep);
      }
      residual[key] = difference;
      velocity[key] = outgoingVelocity - incomingStep / 0.001;
      // Zero-start channels retain their authored anticipation on a fresh request.
      if (fresh && Math.abs(difference) < 1e-6) velocity[key] = 0;
    }
    this.motion = {
      name,
      spec,
      start: now,
      params,
      requested,
      residual,
      velocity,
      blendMs: fresh ? MOTION_ENTRY_MS : MOTION_BLEND_MS,
    };
  }

  private motionDelta(
    name: Motion,
    spec: MotionSpec,
    p: number,
    params: MotionParams,
    requested: boolean,
  ): PoseDelta {
    const delta = spec.delta(p, params);
    if (!requested && name === "nod") {
      // Ambient acknowledgements stay small; requested nods keep their authored range.
      delta.pitch = (delta.pitch ?? 0) * 0.75;
      delta.gazeY = (delta.gazeY ?? 0) * 0.75;
    }
    return delta;
  }

  private recordMotion(delta: PoseDelta, now: number): void {
    if (this.displayedAt !== null && now > this.displayedAt) {
      const elapsed = (now - this.displayedAt) / 1000;
      if (elapsed > 0.05 || (delta === REST_DELTA && this.displayedDelta === REST_DELTA)) {
        this.displayedVelocity = null;
      } else {
        const velocity = (this.displayedVelocity ??= {});
        for (const key of MOTION_KEYS) {
          const rest = motionRest(key);
          let difference = (delta[key] ?? rest) - (this.displayedDelta[key] ?? rest);
          if (angular(key)) difference = shortAngle(difference);
          velocity[key] = motionVelocity(key, difference, elapsed);
        }
      }
    }
    this.displayedDelta = delta;
    this.displayedAt = now;
  }

  private kick({ channel, velocity }: Kick): void {
    if (channel !== "blush") this.springs[channel].velocity += velocity;
  }

  poke(x: number, y: number, wallNow: number): void {
    if (this.pausedAt !== null) return;
    const now = this.animationTime(wallNow);
    this.pokes = this.pokes.filter((time) => wallNow - time < POKE_WINDOW_MS);
    this.pokes.push(wallNow);
    if (this.pokes.length >= POKES_FOR_DIZZY) {
      this.pokes = [];
      this.reaction = { mood: "dizzy", start: now, until: now + 2600 };
      return;
    }
    this.playRequested("poke", now, { x, y });
    this.kick({ channel: "z", velocity: -1.4 });
    this.kick({ channel: "roll", velocity: x * 2 });
    this.reaction = { mood: "happy", start: now + 450, until: now + 1700 };
  }

  setHover(point: { x: number; y: number } | null, wallNow: number): void {
    if (this.pausedAt !== null) {
      // Keep only current hover intent, not a paused stroke gesture.
      this.hover = point;
      this.stroke = { lastX: 0, direction: 0, flips: [] };
      return;
    }
    if (point && this.hover)
      this.trackStroke(point.x - this.hover.x, this.animationTime(wallNow), wallNow);
    this.hover = point;
  }

  private trackStroke(dx: number, now: number, wallNow: number): void {
    const stroke = this.stroke;
    stroke.lastX += dx;
    if (Math.abs(stroke.lastX) < 0.12) return;
    const direction = Math.sign(stroke.lastX);
    stroke.lastX = 0;
    if (direction === stroke.direction) return;
    stroke.direction = direction;
    stroke.flips = stroke.flips.filter((time) => wallNow - time < STROKE_WINDOW_MS);
    stroke.flips.push(wallNow);
    if (stroke.flips.length < STROKE_FLIPS) return;
    stroke.flips = [];
    const petted = this.reaction && now < this.reaction.until && this.reaction.mood !== "dizzy";
    this.reaction = { mood: petted ? "love" : "happy", start: now, until: now + 2400 };
  }

  private currentRadii(t: number, flex = 0): readonly number[] {
    const { from, progress } = this.morph;
    if (from && progress.value === 0) return from;
    const rest = bodyRadii(this.morph.to, t + this.blobOffset);
    const to = this.character.outline?.(rest, { clock: this.bodyClock, flex }) ?? rest;
    if (!from || progress.value === 1) return to;
    // oxlint-disable-next-line unicorn/no-new-array -- Each slot is written below; avoid a separate fill pass.
    const out = (this.morphRadii ??= new Array<number>(PROFILE_SAMPLES));
    for (let i = 0; i < PROFILE_SAMPLES; i++) {
      const a = from[i] ?? 0;
      out[i] = a + ((to[i] ?? a) - a) * progress.value;
    }
    return out;
  }

  private bodyPath(t: number, flex: number): string {
    const progress = this.morph.progress;
    const close = Math.abs(progress.value - 1) < 2e-3 && Math.abs(progress.velocity) < 2e-2;
    if (progress.value !== 1 && close) {
      progress.settle(1);
      this.cachedBody = null;
    }
    const settled = progress.value === 1 && progress.velocity === 0;
    // A moving outline is drawn again only when its clock or its flex moved.
    const drawn = this.drawnOutline;
    const outlineFlex = Math.round(flex * 500) / 500;
    // The drop's sway is multiplied by flex. Keep its clock running for the next jump.
    const outlineClock = this.morph.to === "drop" && !outlineFlex ? 0 : this.bodyClock;
    const moved =
      this.character.outline !== undefined &&
      (drawn.clock !== outlineClock || drawn.flex !== outlineFlex);
    const changing = !settled || this.morph.to === "blob" || moved;
    if (this.cachedBody === null || changing) {
      const body = this.morph.to;
      if (settled) this.morph.from = null;
      const resting =
        settled &&
        body !== "blob" &&
        (!this.character.outline || (!outlineClock && !outlineFlex));
      this.cachedBody = resting ? (restingPaths.get(body) ?? null) : null;
      if (this.cachedBody === null) {
        this.cachedBody = radialPath(this.currentRadii(t, outlineFlex), BODY_RADIUS);
        if (resting) restingPaths.set(body, this.cachedBody);
      }
      drawn.clock = outlineClock;
      drawn.flex = outlineFlex;
    }
    return this.cachedBody;
  }

  private updateMood(now: number, env: Environment, wallNow: number): void {
    const { mood, sleepAfter, drowsyFor } = this.input;
    let phase: SleepPhase = "awake";
    if (mood === "waiting" && sleepAfter > 0) {
      const idle = wallNow - env.lastActivity;
      if (idle >= sleepAfter + drowsyFor) phase = "asleep";
      else if (idle >= sleepAfter) phase = "drowsy";
    }
    if (this.sleep !== "awake" && phase === "awake") this.playAuto("wake", now);
    this.sleep = phase;

    let next: Mood = mood;
    if (phase !== "awake") next = phase;
    else if (this.reaction && now >= this.reaction.until) this.reaction = null;
    else if (this.reaction && now >= this.reaction.start) next = this.reaction.mood;

    if (next !== this.mood) {
      this.mood = next;
      this.moodStart = now;
      this.nextAmbient = now + ambientDelay(next, this.random, this.character.ambient) * 1000;
    }
  }

  private targetPose(now: number, env: Environment, still = false, dt = 0): MoodPose {
    const moodTime = (now - this.moodStart) / 1000;
    const shared = MOOD_TARGETS[this.mood](moodTime, this.noise, this.input.ambient);
    const own = this.character.moods?.[this.mood];
    const target: MoodPose = {
      ...NEUTRAL_POSE,
      ...(own ? own(shared, moodTime, this.noise, this.input.ambient) : shared),
    };
    const look = this.hover ?? (target.attentive ? env.look : null);
    const attention = this.attention.update({
      point: look,
      now,
      hover: this.hover !== null,
      lastActivity: env.lastActivity,
      still,
    });
    const autoTurn = this.motion && !this.motion.requested && turnsAway(this.motion.name);
    if ((attention || this.input.world === "space") && autoTurn) {
      this.startMotion("settle", now, { x: 0, y: 0 }, false);
    }
    if (attention) {
      const strength = this.hover ? 0.9 : 0.75;
      target.gazeX = attention.eyes.x * strength;
      target.gazeY = attention.eyes.y * strength;
      target.yaw += attention.head.x * 0.32;
      target.pitch += attention.head.y * 0.22;
    }
    if (this.hover) target.eyeScale *= 1.08;
    if (!still) this.breathing.apply(target, now, this.breathStrength.value);
    if (this.input.world === "space") {
      let strength = 1;
      if (attention || this.motion?.requested) strength = 0;
      else if (this.sleep !== "awake") strength = 0.1;
      else if (SPACE_DAMPED_MOODS.has(this.mood)) strength = 0.45;
      if (still) this.spaceStrength.settle(strength);
      else this.spaceStrength.advance(strength, dt);
      const spaceMotion = (this.space ??= new SpaceMotion(
        seededRandom(hashSeed(`${this.seed}:space`)),
        this.spaceStart,
        this.spacePhase,
        this.spaceInitialAmbient,
      ));
      const space = spaceMotion.sample(now, this.input.ambient);
      for (const key of SPACE_KEYS) {
        target[key] += space[key] * this.spaceStrength.value;
      }
    }
    return target;
  }

  private eyeFactor(kind: EyeKind, now: number): number {
    const swap = this.eyeSwap;
    if (kind !== (swap.next ?? swap.current)) {
      swap.next = kind === swap.current ? null : kind;
      swap.start = now;
      swap.from = swap.value;
      if (!swap.next) {
        swap.duration = 110;
      } else if (kind === "closed") {
        swap.duration = 700;
      } else {
        swap.duration = 90;
      }
    }
    const p = clamp01((now - swap.start) / swap.duration);
    const eased = smoothstepUnclamped(p);
    if (swap.next) {
      swap.value = swap.from * (1 - eased);
      if (p === 1) {
        swap.current = swap.next;
        swap.next = null;
        swap.start = now;
        swap.duration = 110;
        swap.from = 0;
      }
    } else {
      swap.value = swap.from + (1 - swap.from) * eased;
    }
    return swap.value;
  }

  private speech(t: number): number {
    if (this.input.level !== null) return clamp01(this.input.level);
    if (!this.input.speaking) return 0;
    const syllables = Math.max(0, Math.sin(t * 16 + this.noise.smooth(9, t * 3) * 2));
    const words = clamp01(0.6 + this.noise.smooth(10, t * 2) * 0.9);
    return syllables * words;
  }

  frame(wallNow: number, env: Environment, size?: number): Frame {
    let frozen: Frame | null = null;
    if (this.pausedAt !== null) {
      frozen = this.rendered;
      this.timeOffset = wallNow - this.pausedAt;
      this.lastFrame = this.pausedAt;
      this.pausedAt = null;
      this.displayedVelocity = null;
      this.displayedAt = null;
    }
    const now = this.animationTime(wallNow);
    const dt =
      this.lastFrame === null ? 0 : Math.min(0.05, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.updateMood(now, env, wallNow);
    let breathStrength = 1;
    if (this.mood === "asleep") {
      breathStrength = 2.5;
    } else if (this.mood === "drowsy") {
      breathStrength = 1.5;
    }
    this.breathStrength.advance(breathStrength, dt);
    this.bodyClock += this.tempo.advance(this.clockSpeed(), dt) * dt;
    const pose = this.targetPose(now, env, false, dt);
    for (const key of SIMULATED_POSE_KEYS) pose[key] = this.springs[key].advance(pose[key], dt);
    if (now >= this.morph.startAt) this.morph.progress.advance(1, dt);
    this.runAmbient(now);
    const waiting =
      this.mood === "waiting" && this.input.ambient !== "lively" && this.input.world === "floor";
    const active = this.motion || this.attention.active || this.semanticDirty;
    const small = size !== undefined && size > 0 && size <= 56;
    const idleSize = small && waiting && !active ? size : undefined;
    const frame = this.compose(now, pose, true, frozen ? undefined : idleSize, frozen);
    this.rendered = frame;
    this.semanticDirty = false;
    return this.rendered;
  }

  private runAmbient(now: number): void {
    if (now < this.nextAmbient) return;
    const own = this.character.ambient;
    this.nextAmbient = now + ambientDelay(this.mood, this.random, own) * 1000;
    if (this.motion || this.sleep !== "awake") return;
    const pick = pickAmbient(this.mood, this.input.world, this.input.ambient, this.random, own);
    if (!pick) return;
    if (
      (this.attention.active || this.input.world === "space") &&
      ("kick" in pick || (pick.motion !== "nod" && pick.motion !== "wink"))
    )
      return;
    if ("motion" in pick) this.playAuto(pick.motion, now);
    else this.kick(pick.kick);
  }

  pause(wallNow: number): void {
    if (this.pausedAt !== null) return;
    this.pausedAt = this.lastFrame ?? this.animationTime(wallNow);
    this.displayedVelocity = null;
    this.displayedAt = null;
  }

  still(wallNow: number, env: Environment): Frame {
    if (this.pausedAt === null) {
      this.pause(wallNow);
      if (this.rendered && !this.semanticDirty) return this.rendered;
    }
    const now = this.animationTime(wallNow);
    const previousMood = this.mood;
    this.updateMood(now, env, wallNow);
    if (this.rendered && !this.semanticDirty && this.mood === previousMood) return this.rendered;
    this.moodStart = now - 600;
    const target = this.targetPose(now, env, true);
    for (const key of SIMULATED_POSE_KEYS) this.springs[key].settle(target[key]);
    this.tempo.settle(this.clockSpeed());
    this.morph.progress.settle(1);
    this.cachedBody = null;
    this.motion = null;
    this.displayedDelta = REST_DELTA;
    this.displayedVelocity = null;
    this.displayedAt = null;
    this.blinking.reset(now);
    this.eyeSwap = {
      current: target.eyeKind,
      next: null,
      start: 0,
      duration: 110,
      from: 1,
      value: 1,
    };
    this.particleKey = target.particles && `${this.mood}:${target.particles}`;
    this.particleStart = now - 1000;
    this.nextAmbient = now + ambientDelay(this.mood, this.random, this.character.ambient) * 1000;
    this.lastFrame = now;
    this.rendered = this.compose(now, target, false);
    this.semanticDirty = false;
    return this.rendered;
  }

  private compose(
    now: number,
    pose: MoodPose,
    live: boolean,
    idleSize?: number,
    frozen?: Frame | null,
  ): Frame {
    const t = now / 1000;
    let openL = 1;
    let openR = 1;
    let kind = pose.eyeKind;
    let displayed = REST_DELTA;
    if (this.motion) {
      const spec = this.motion.spec;
      const p = (now - this.motion.start) / 1000 / spec.duration;
      if (p >= 1) {
        this.motion = null;
      } else {
        const delta = this.motionDelta(
          this.motion.name,
          spec,
          Math.max(0, p),
          this.motion.params,
          this.motion.requested,
        );
        const blend = clamp01((now - this.motion.start) / this.motion.blendMs);
        if (blend < 1) {
          // The Hermite residual preserves entry position/velocity, then decays to zero.
          const position = 2 * blend ** 3 - 3 * blend ** 2 + 1;
          const velocity = ((blend ** 3 - 2 * blend ** 2 + blend) * this.motion.blendMs) / 1000;
          for (const key of MOTION_KEYS) {
            delta[key] =
              (delta[key] ?? motionRest(key)) +
              (this.motion.residual[key] ?? 0) * position +
              (this.motion.velocity[key] ?? 0) * velocity;
          }
          delta.openL = clamp01(delta.openL ?? 1);
          delta.openR = clamp01(delta.openR ?? 1);
        } else {
          if (delta.openL !== undefined) delta.openL = clamp01(delta.openL);
          if (delta.openR !== undefined) delta.openR = clamp01(delta.openR);
        }
        displayed = delta;
        for (const key of SIMULATED_POSE_KEYS) {
          const value = delta[key];
          if (value) pose[key] += value;
        }
        if (delta.openL !== undefined) openL *= delta.openL;
        if (delta.openR !== undefined) openR *= delta.openR;
        kind = delta.eyeKind ?? kind;
      }
    }
    this.recordMotion(displayed, now);
    const blink = live
      ? this.blinking.sample(now, pose.blinks && kind === "open" && this.motion?.name !== "wink")
      : 1;
    const swap = live ? this.eyeFactor(kind, now) : 1;
    const voice = live ? this.speech(t) : 0;
    pose.squashY += voice * 0.06;
    pose.squashX -= voice * 0.03;
    pose.eyeOpen += voice * 0.08;

    const particleKey = pose.particles && `${this.mood}:${pose.particles}`;
    if (particleKey !== this.particleKey) {
      this.particleKey = particleKey;
      this.particleStart = now;
    }

    if (frozen) {
      this.waitingPoseValid = false;
      return frozen;
    }

    const body = this.bodyPath(t, pose.flex);
    // Keep advancing the simulation. Batch tiny idle movements on the same wall-clock
    // boundaries across faces, even when their animation clocks started at different times.
    const open = blink === 1 && swap === 1 && kind === "open";
    if (idleSize && open && !voice) {
      const slot = Math.floor((now + this.timeOffset) / 100);
      const last = this.waitingPose;
      const sameSlot = this.waitingPoseValid && slot === this.waitingSlot;
      if (sameSlot && last && this.rendered?.body === body) {
        const threshold = 0.1 / idleSize;
        let close = true;
        for (let i = 0; i < SIMULATED_POSE_KEYS.length; i++) {
          const key = SIMULATED_POSE_KEYS[i]!;
          if (!(Math.abs(pose[key] - last[key]) < threshold)) {
            close = false;
            break;
          }
        }
        if (close) return this.rendered;
      }
      this.waitingSlot = slot;
      if (last) {
        for (let i = 0; i < SIMULATED_POSE_KEYS.length; i++) {
          const key = SIMULATED_POSE_KEYS[i]!;
          last[key] = pose[key];
        }
      } else {
        this.waitingPose = simulatedPoseRecord((key) => pose[key]);
      }
      this.waitingPoseValid = true;
    } else {
      this.waitingPoseValid = false;
    }
    const geometry = bodyGeometry(this.morph.to);
    return buildFrame(
      {
        body,
        geometry,
        eyes: this.input.eyes,
        world: this.input.world,
        pose,
        eyeKind: live ? this.eyeSwap.current : kind,
        eyeVisibility: swap,
        eyeSpin: pose.eyeSpin,
        openL: openL * blink * swap,
        openR: openR * blink * swap,
        eyeLift: voice * 1.4,
        particles: pose.particles,
        particleAge: live ? (now - this.particleStart) / 1000 : 1,
        t,
      },
      this.eyeCache,
    );
  }
}
