import { hashSeed, seededRandom } from "../config/generate.ts";
import type { AmbientLevel, AvatarBody, EyeStyle, Mood, World } from "../config/presets.ts";
import { BODY_RADIUS, bodyGeometry, bodyRadii } from "../geometry/bodies.ts";
import { radialPath } from "../geometry/path.ts";
import { Attention } from "./behaviors/attention.ts";
import { Blinking } from "./behaviors/blinking.ts";
import { Breathing } from "./behaviors/breathing.ts";
import type { BodyCharacter } from "./characters/character.ts";
import { CHARACTERS } from "./characters/registry.ts";
import { buildFrame, type EyeFrameCache, type Frame } from "./frame.ts";
import {
  ambientDelay,
  BIG_MOTIONS,
  pickAmbient,
  transitionMotion,
} from "./gestures/choreography.ts";
import { MOTIONS, type Motion, type MotionParams } from "./gestures/gestures.ts";
import { clamp01, shortAngle, smoothstepUnclamped, TAU } from "./math.ts";
import { MOOD_TARGETS } from "./moods.ts";
import { createNoise, type Noise } from "./noise.ts";
import {
  NEUTRAL_POSE,
  POSE_KEYS,
  poseRecord,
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
type MotionKey = (typeof MOTION_KEYS)[number];

const DEFAULT_SPRING: SpringConfig = { stiffness: 120, damping: 16 };
const SPRINGS = new Map<keyof Pose, SpringConfig>(
  (
    [
      [{ stiffness: 260, damping: 26 }, "gazeX", "gazeY"],
      [{ stiffness: 110, damping: 13 }, "roll"],
      [{ stiffness: 600, damping: 34 }, "hop"],
      [{ stiffness: 60, damping: 11 }, "z"],
      [{ stiffness: 380, damping: 15 }, "squashX", "squashY"],
      [{ stiffness: 200, damping: 20 }, "scale", "flex"],
      [{ stiffness: 400, damping: 36 }, "eyeOpen"],
      [{ stiffness: 300, damping: 20 }, "eyeScale", "eyeScaleL", "eyeScaleR"],
      [{ stiffness: 220, damping: 28 }, "lidInner", "lidOuter"],
    ] satisfies [SpringConfig, ...(keyof Pose)[]][]
  ).flatMap(([config, ...keys]) => keys.map((key) => [key, config] as const)),
);

const restingPaths = new Map<AvatarBody, string>();
const MOTION_KEYS = [...POSE_KEYS, "openL", "openR"] as const;
const ANGULAR_KEYS = new Set<MotionKey>(["yaw", "pitch", "roll"]);
const SPACE_DAMPED_MOODS = new Set<Mood>(["happy", "love", "surprised", "dizzy"]);
const SPACE_KEYS = ["x", "hop", "z", "yaw", "pitch", "roll"] as const;
const TURN_AWAY_MOTIONS = new Set<Motion>([...BIG_MOTIONS, "lookAround", "spinDizzy"]);
const BREATH_STRENGTH: Partial<Record<Mood, number>> = { asleep: 2.5, drowsy: 1.5 };
const REST_DELTA: PoseDelta = {};
const ZERO_PARAMS: MotionParams = { x: 0, y: 0 };

const restValue = (key: MotionKey) => (key === "openL" || key === "openR" ? 1 : 0);
const channelAt = (delta: PoseDelta, key: MotionKey) => delta[key] ?? restValue(key);
const channelDiff = (key: MotionKey, a: number, b: number) =>
  ANGULAR_KEYS.has(key) ? shortAngle(a - b) : a - b;
const velocityLimit = (key: MotionKey): number => {
  if (key === "hop" || key === "x") return 160;
  if (key === "yaw") return 50;
  if (ANGULAR_KEYS.has(key) || key === "openL" || key === "openR") return 20;
  if (key === "gazeX" || key === "gazeY") return 10;
  return key === "squashX" || key === "squashY" || key === "scale" ? 3 : 6;
};
const eyeSwapState = (current: EyeKind, start = 0, from = 1, next: EyeKind | null = null) => ({
  current,
  next,
  start,
  duration: 110,
  from,
  value: from,
});

interface ActiveMotion {
  name: Motion;
  duration: number;
  start: number;
  requested: boolean;
  sample: (p: number) => PoseDelta;
  residual: PoseDelta;
  velocity: PoseDelta;
  blendMs: number;
}

export class AvatarController {
  private readonly noise: Noise;
  private readonly random: () => number;
  private readonly attention: Attention;
  private readonly breathing: Breathing;
  private readonly breathStrength = new Spring(1, { stiffness: 30, damping: 12 });
  private readonly springs: Record<keyof Pose, Spring>;
  private readonly blinking: Blinking;
  private readonly space: SpaceMotion;
  private readonly spaceStrength = new Spring(1, { stiffness: 60, damping: 18 });
  private readonly tempo: Spring;
  private readonly outlineScratch: number[] = [];
  private readonly blobOffset: number;
  private readonly eyeCache: EyeFrameCache = [];
  private readonly morphProgress = new Spring(1, { stiffness: 300, damping: 35 });
  private morphFrom: readonly number[] | null = null;
  private morphStartAt = 0;
  private character: BodyCharacter;
  private mood: Mood;
  private moodStart: number;
  private particleKey: string | null = null;
  private particleStart = 0;
  private sleep: SleepPhase = "awake";
  private motion: ActiveMotion | null = null;
  private displayedDelta: PoseDelta = REST_DELTA;
  private displayedVelocity: PoseDelta | null = null;
  private displayedAt: number | null = null;
  private reaction: { mood: Mood; start: number; until: number } | null = null;
  private pokes: number[] = [];
  private hover: { x: number; y: number } | null = null;
  private stroke = { lastX: 0, direction: 0, flips: new Array<number>() };
  private eyeSwap = eyeSwapState("open");
  private nextAmbient = 0;
  private lastFrame: number | null = null;
  private cachedBody: string | null = null;
  private timeOffset = 0;
  private pausedAt: number | null = null;
  private rendered: Frame | null = null;
  private waitingPose: Pose | null = null;
  private waitingSlot = Number.NaN;
  private semanticDirty = false;
  private bodyClock = 0;
  private drawnOutline = { clock: Number.NaN, flex: Number.NaN };

  constructor(
    seed: number,
    private input: ControllerInput,
    now: number,
  ) {
    this.noise = createNoise(seed % 997);
    this.random = seededRandom(seed);
    this.attention = new Attention(seededRandom(hashSeed(`${seed}:attention`)));
    this.breathing = new Breathing(seededRandom(hashSeed(`${seed}:breathing`)), now);
    this.character = CHARACTERS[input.body];
    this.springs = poseRecord((key) => new Spring(NEUTRAL_POSE[key], this.springConfig(key)));
    this.mood = input.mood;
    this.tempo = new Spring(this.clockSpeed(), { stiffness: 20, damping: 9 });
    this.moodStart = now;
    this.blinking = new Blinking(
      seededRandom(hashSeed(`${seed}:blinking`)),
      now,
      800 + this.random() * 2500,
    );
    this.blobOffset = this.random() * 100;
    this.space = new SpaceMotion(
      seededRandom(hashSeed(`${seed}:space`)),
      now,
      this.random() * TAU,
      input.ambient,
    );
    this.scheduleAmbient(now);
  }

  get currentMood(): Mood {
    return this.mood;
  }

  private springConfig(key: keyof Pose): SpringConfig {
    return this.character.springs?.[key] ?? SPRINGS.get(key) ?? DEFAULT_SPRING;
  }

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

  private scheduleAmbient(now: number): void {
    this.nextAmbient = now + ambientDelay(this.mood, this.random, this.character.ambient) * 1000;
  }

  private clearMotion(all = false): void {
    this.displayedVelocity = null;
    this.displayedAt = null;
    if (all) {
      this.motion = null;
      this.displayedDelta = REST_DELTA;
    }
  }

  update(input: ControllerInput, wallNow: number): void {
    const now = this.animationTime(wallNow);
    const prev = this.input;
    const visual =
      input.body !== prev.body || input.eyes !== prev.eyes || input.world !== prev.world;
    this.semanticDirty ||= visual || input.mood !== prev.mood || input.ambient !== prev.ambient;
    if (this.pausedAt !== null && input.mood !== prev.mood) this.reaction = null;
    if (input.body !== prev.body) {
      this.morphFrom = [...this.currentRadii(now / 1000)];
      this.morphProgress.settle(0);
      this.morphStartAt = now + 330;
      this.character = CHARACTERS[input.body];
      for (const key of POSE_KEYS) this.springs[key].configure(this.springConfig(key));
      if (this.pausedAt === null) this.startMotion("turnAround", now);
    }
    if (input.mood !== prev.mood && this.pausedAt === null) {
      const transition = transitionMotion(this.mood, input.mood, input.ambient);
      if (transition) this.startMotion(transition, now);
    }
    this.input = input;
  }

  play(name: Motion, wallNow: number, params: MotionParams = ZERO_PARAMS): void {
    if (this.pausedAt !== null) return;
    const now = this.animationTime(wallNow);
    this.attention.interact(now);
    this.startMotion(name, now, params, true);
  }

  private startMotion(
    name: Motion,
    now: number,
    params: MotionParams = ZERO_PARAMS,
    requested = false,
  ): void {
    const faceAway =
      (this.attention.active || this.input.world === "space") && TURN_AWAY_MOTIONS.has(name);
    if (!requested && (this.motion?.requested || faceAway)) return;
    const spec = this.character.motions?.[name] ?? MOTIONS[name];
    const scaleNod = !requested && name === "nod";
    const sample = (p: number): PoseDelta => {
      const delta = spec.delta(p, params);
      if (scaleNod) {
        delta.pitch = (delta.pitch ?? 0) * 0.75;
        delta.gazeY = (delta.gazeY ?? 0) * 0.75;
      }
      return delta;
    };
    const age = this.displayedAt === null ? Infinity : Math.max(0, now - this.displayedAt);
    const prevVel = age <= 50 ? this.displayedVelocity : null;
    const dtMs = prevVel ? age : 0;
    const fresh = MOTION_KEYS.every(
      (k) =>
        Math.abs(channelAt(this.displayedDelta, k) - restValue(k)) < 1e-6 &&
        Math.abs(prevVel?.[k] ?? 0) < 1e-6,
    );
    const residual: PoseDelta = {};
    const velocity: PoseDelta = {};
    const incoming = sample(0);
    const next = sample(0.001 / spec.duration);
    for (const k of MOTION_KEYS) {
      const outVel = prevVel?.[k] ?? 0;
      const inc = channelAt(incoming, k);
      const diff = channelDiff(k, channelAt(this.displayedDelta, k) + (outVel * dtMs) / 1000, inc);
      residual[k] = diff;
      // Zero-start channels retain their authored anticipation on a fresh request.
      velocity[k] =
        fresh && Math.abs(diff) < 1e-6
          ? 0
          : outVel - channelDiff(k, channelAt(next, k), inc) / 0.001;
    }
    this.motion = {
      name,
      duration: spec.duration,
      start: now,
      requested,
      sample,
      residual,
      velocity,
      blendMs: fresh ? 80 : 400,
    };
  }

  private recordMotion(delta: PoseDelta, now: number): void {
    if (this.displayedAt !== null && now > this.displayedAt) {
      const elapsed = (now - this.displayedAt) / 1000;
      if (elapsed > 0.05 || (delta === REST_DELTA && this.displayedDelta === REST_DELTA)) {
        this.displayedVelocity = null;
      } else {
        const out = (this.displayedVelocity ??= {});
        for (const k of MOTION_KEYS) {
          const v =
            channelDiff(k, channelAt(delta, k), channelAt(this.displayedDelta, k)) / elapsed;
          // Piecewise curve jumps are not momentum. Do not amplify them with a long residual.
          out[k] = Math.abs(v) <= velocityLimit(k) ? v : 0;
        }
      }
    }
    this.displayedDelta = delta;
    this.displayedAt = now;
  }

  poke(x: number, y: number, wallNow: number): void {
    if (this.pausedAt !== null) return;
    const now = this.animationTime(wallNow);
    this.pokes = [...this.pokes.filter((t) => wallNow - t < 2500), wallNow];
    if (this.pokes.length >= 4) {
      this.pokes = [];
      this.reaction = { mood: "dizzy", start: now, until: now + 2600 };
      return;
    }
    this.play("poke", wallNow, { x, y });
    this.springs.z.velocity -= 1.4;
    this.springs.roll.velocity += x * 2;
    this.reaction = { mood: "happy", start: now + 450, until: now + 1700 };
  }

  setHover(point: { x: number; y: number } | null, wallNow: number): void {
    const previous = this.hover;
    this.hover = point;
    if (this.pausedAt !== null) {
      this.stroke = { lastX: 0, direction: 0, flips: [] };
      return;
    }
    if (!point || !previous) return;
    const stroke = this.stroke;
    stroke.lastX += point.x - previous.x;
    if (Math.abs(stroke.lastX) < 0.12) return;
    const direction = Math.sign(stroke.lastX);
    stroke.lastX = 0;
    if (direction === stroke.direction) return;
    stroke.direction = direction;
    stroke.flips = [...stroke.flips.filter((t) => wallNow - t < 1200), wallNow];
    if (stroke.flips.length < 4) return;
    stroke.flips = [];
    const now = this.animationTime(wallNow);
    const petted = this.reaction && now < this.reaction.until && this.reaction.mood !== "dizzy";
    this.reaction = { mood: petted ? "love" : "happy", start: now, until: now + 2400 };
  }

  private currentRadii(t: number, flex = 0): readonly number[] {
    const from = this.morphFrom;
    const progress = this.morphProgress.value;
    if (from && progress === 0) return from;
    const rest = bodyRadii(this.input.body, t + this.blobOffset);
    const to =
      this.character.outline?.(rest, { clock: this.bodyClock, flex }, this.outlineScratch) ?? rest;
    if (!from || progress === 1) return to;
    return from.map((a, i) => a + ((to[i] ?? a) - a) * progress);
  }

  private bodyPath(t: number, flex: number): string {
    const progress = this.morphProgress;
    const close = Math.abs(progress.value - 1) < 2e-3 && Math.abs(progress.velocity) < 2e-2;
    if (progress.value !== 1 && close) {
      progress.settle(1);
      this.cachedBody = null;
    }
    const settled = progress.value === 1 && progress.velocity === 0;
    const body = this.input.body;
    const outlineFlex = Math.round(flex * 500) / 500;
    const outlineClock = body === "drop" && !outlineFlex ? 0 : this.bodyClock;
    const hasOutline = this.character.outline !== undefined;
    const moved =
      hasOutline &&
      (this.drawnOutline.clock !== outlineClock || this.drawnOutline.flex !== outlineFlex);
    const staticBody = settled && body !== "blob";
    if (this.cachedBody !== null && staticBody && !moved) return this.cachedBody;
    if (settled) this.morphFrom = null;
    const resting = staticBody && (!hasOutline || (!outlineClock && !outlineFlex));
    const path =
      (resting ? restingPaths.get(body) : undefined) ??
      radialPath(this.currentRadii(t, outlineFlex), BODY_RADIUS);
    if (resting) restingPaths.set(body, path);
    this.drawnOutline.clock = outlineClock;
    this.drawnOutline.flex = outlineFlex;
    return (this.cachedBody = path);
  }

  private updateMood(now: number, env: Environment, wallNow: number): void {
    const { mood, sleepAfter, drowsyFor } = this.input;
    let phase: SleepPhase = "awake";
    if (mood === "waiting" && sleepAfter > 0) {
      const idle = wallNow - env.lastActivity;
      if (idle >= sleepAfter + drowsyFor) phase = "asleep";
      else if (idle >= sleepAfter) phase = "drowsy";
    }
    if (this.sleep !== "awake" && phase === "awake") this.startMotion("wake", now);
    this.sleep = phase;

    let next: Mood = phase === "awake" ? mood : phase;
    if (phase === "awake" && this.reaction) {
      if (now >= this.reaction.until) this.reaction = null;
      else if (now >= this.reaction.start) next = this.reaction.mood;
    }
    if (next !== this.mood) {
      this.mood = next;
      this.moodStart = now;
      this.scheduleAmbient(now);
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
    const attention = this.attention.update({
      point: this.hover ?? (target.attentive ? env.look : null),
      now,
      hover: this.hover !== null,
      lastActivity: env.lastActivity,
      still,
    });
    const autoTurn =
      this.motion && !this.motion.requested && TURN_AWAY_MOTIONS.has(this.motion.name);
    if ((attention || this.input.world === "space") && autoTurn) this.startMotion("settle", now);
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
      let strength = SPACE_DAMPED_MOODS.has(this.mood) ? 0.45 : 1;
      if (attention || this.motion?.requested) strength = 0;
      else if (this.sleep !== "awake") strength = 0.1;
      if (still) this.spaceStrength.settle(strength);
      else this.spaceStrength.advance(strength, dt);
      const space = this.space.sample(now, this.input.ambient);
      for (const key of SPACE_KEYS) target[key] += space[key] * this.spaceStrength.value;
    }
    return target;
  }

  private eyeFactor(kind: EyeKind, now: number): number {
    const swap = this.eyeSwap;
    if (kind !== (swap.next ?? swap.current)) {
      swap.next = kind === swap.current ? null : kind;
      swap.start = now;
      swap.from = swap.value;
      swap.duration = kind === "closed" ? 700 : 90;
      if (!swap.next) swap.duration = 110;
    }
    const p = clamp01((now - swap.start) / swap.duration);
    const eased = smoothstepUnclamped(p);
    if (!swap.next) return (swap.value = swap.from + (1 - swap.from) * eased);
    swap.value = swap.from * (1 - eased);
    if (p === 1) this.eyeSwap = eyeSwapState(swap.next, now, 0);
    return swap.value;
  }

  frame(wallNow: number, env: Environment, size = 0): Frame {
    let frozen: Frame | null = null;
    if (this.pausedAt !== null) {
      frozen = this.rendered;
      this.timeOffset = wallNow - this.pausedAt;
      this.lastFrame = this.pausedAt;
      this.pausedAt = null;
      this.clearMotion();
    }
    const now = this.animationTime(wallNow);
    const dt =
      this.lastFrame === null ? 0 : Math.min(0.05, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.updateMood(now, env, wallNow);
    this.breathStrength.advance(BREATH_STRENGTH[this.mood] ?? 1, dt);
    this.bodyClock += this.tempo.advance(this.clockSpeed(), dt) * dt;
    const pose = this.targetPose(now, env, false, dt);
    for (const key of POSE_KEYS) pose[key] = this.springs[key].advance(pose[key], dt);
    if (now >= this.morphStartAt) this.morphProgress.advance(1, dt);
    this.runAmbient(now);
    const waiting =
      this.mood === "waiting" && this.input.ambient !== "lively" && this.input.world === "floor";
    const active = this.motion || this.attention.active || this.semanticDirty;
    const idleSize = size > 0 && size <= 56 && waiting && !active ? size : 0;
    this.rendered = this.compose(now, pose, true, idleSize, frozen);
    this.semanticDirty = false;
    return this.rendered;
  }

  private runAmbient(now: number): void {
    if (now < this.nextAmbient) return;
    this.scheduleAmbient(now);
    if (this.motion || this.sleep !== "awake") return;
    const { world, ambient } = this.input;
    const pick = pickAmbient(this.mood, world, ambient, this.random, this.character.ambient);
    if (!pick) return;
    const engaged = this.attention.active || world === "space";
    if ("motion" in pick) {
      if (!engaged || pick.motion === "nod" || pick.motion === "wink")
        this.startMotion(pick.motion, now);
    } else if (!engaged) {
      this.springs[pick.kick.channel].velocity += pick.kick.velocity;
    }
  }

  pause(wallNow: number): void {
    if (this.pausedAt !== null) return;
    this.pausedAt = this.lastFrame ?? this.animationTime(wallNow);
    this.clearMotion();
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
    for (const key of POSE_KEYS) this.springs[key].settle(target[key]);
    this.tempo.settle(this.clockSpeed());
    this.morphProgress.settle(1);
    this.cachedBody = null;
    this.clearMotion(true);
    this.blinking.reset(now);
    this.eyeSwap = eyeSwapState(target.eyeKind);
    this.particleKey = target.particles && `${this.mood}:${target.particles}`;
    this.particleStart = now - 1000;
    this.scheduleAmbient(now);
    this.lastFrame = now;
    this.rendered = this.compose(now, target, false);
    this.semanticDirty = false;
    return this.rendered;
  }

  private compose(
    now: number,
    pose: MoodPose,
    live: boolean,
    idleSize = 0,
    frozen?: Frame | null,
  ): Frame {
    const t = now / 1000;
    let displayed = REST_DELTA;
    const m = this.motion;
    if (m) {
      const p = (now - m.start) / 1000 / m.duration;
      if (p >= 1) {
        this.motion = null;
      } else {
        displayed = m.sample(Math.max(0, p));
        const b = clamp01((now - m.start) / m.blendMs);
        if (b < 1) {
          // The Hermite residual preserves entry position/velocity, then decays to zero.
          const pos = 2 * b ** 3 - 3 * b ** 2 + 1;
          const vel = ((b ** 3 - 2 * b ** 2 + b) * m.blendMs) / 1000;
          for (const k of MOTION_KEYS) {
            displayed[k] =
              channelAt(displayed, k) + (m.residual[k] ?? 0) * pos + (m.velocity[k] ?? 0) * vel;
          }
        }
        if (displayed.openL !== undefined) displayed.openL = clamp01(displayed.openL);
        if (displayed.openR !== undefined) displayed.openR = clamp01(displayed.openR);
        for (const k of POSE_KEYS) pose[k] += displayed[k] ?? 0;
      }
    }
    this.recordMotion(displayed, now);
    const kind = displayed.eyeKind ?? pose.eyeKind;
    const blink = live
      ? this.blinking.sample(now, pose.blinks && kind === "open" && this.motion?.name !== "wink")
      : 1;
    const swap = live ? this.eyeFactor(kind, now) : 1;
    let voice = 0;
    if (live) {
      if (this.input.level !== null) voice = clamp01(this.input.level);
      else if (this.input.speaking) {
        voice =
          Math.max(0, Math.sin(t * 16 + this.noise.smooth(9, t * 3) * 2)) *
          clamp01(0.6 + this.noise.smooth(10, t * 2) * 0.9);
      }
    }
    pose.squashY += voice * 0.06;
    pose.squashX -= voice * 0.03;
    pose.eyeOpen += voice * 0.08;

    const particleKey = pose.particles && `${this.mood}:${pose.particles}`;
    if (particleKey !== this.particleKey) {
      this.particleKey = particleKey;
      this.particleStart = now;
    }

    if (frozen) {
      this.waitingSlot = Number.NaN;
      return frozen;
    }

    const body = this.bodyPath(t, pose.flex);
    const open = blink === 1 && swap === 1 && kind === "open";
    if (idleSize && open && !voice) {
      const slot = Math.floor((now + this.timeOffset) / 100);
      const last = this.waitingPose;
      if (slot === this.waitingSlot && last && this.rendered?.body === body) {
        const threshold = 0.1 / idleSize;
        if (POSE_KEYS.every((k) => Math.abs(pose[k] - last[k]) < threshold)) return this.rendered;
      }
      this.waitingSlot = slot;
      this.waitingPose = { ...pose };
    } else {
      this.waitingSlot = Number.NaN;
    }
    return buildFrame(
      {
        body,
        geometry: bodyGeometry(this.input.body),
        eyes: this.input.eyes,
        world: this.input.world,
        pose,
        eyeKind: live ? this.eyeSwap.current : kind,
        eyeVisibility: swap,
        eyeSpin: pose.eyeSpin,
        openL: (displayed.openL ?? 1) * blink * swap,
        openR: (displayed.openR ?? 1) * blink * swap,
        eyeLift: voice * 1.4,
        particles: pose.particles,
        particleAge: live ? (now - this.particleStart) / 1000 : 1,
        t,
      },
      this.eyeCache,
    );
  }
}
