import { encodeAvatarCode } from "./code.ts";
import { hslToHex } from "./color.ts";
import {
  AVAILABLE_BODIES,
  BODY_COLOR_NAMES,
  BODY_EYES,
  readableEyesForColor,
  type AvatarBody,
  type BodyColorName,
} from "./presets.ts";
import type { AvatarConfig } from "./resolve.ts";

/** A 32-bit hash of a string or number (cyrb-style mixing). */
export function hashSeed(seed: string | number): number {
  const text = String(seed);
  let h1 = 0xde_ad_be_ef;
  let h2 = 0x41_c6_ce_57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2_654_435_761);
    h2 = Math.imul(h2 ^ code, 1_597_334_677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2_246_822_507) ^ Math.imul(h2 ^ (h2 >>> 13), 3_266_489_909);
  return h1 >>> 0;
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface GenerateOptions {
  /** Share of avatars that get an invented colour instead of a preset, from 0 to 1. */
  customColorShare?: number;
}

function pick<T>(random: () => number, list: readonly T[]): T {
  const item = list[Math.floor(random() * list.length)];
  if (item === undefined) throw new Error("Cannot pick from an empty list.");
  return item;
}

/**
 * A look picked from a seed, such as an agent id or name. The same seed always gives the same
 * avatar, and the eyes always stay readable on the body.
 */
export function generateAvatar(seed: string | number, options: GenerateOptions = {}): AvatarConfig {
  const random = seededRandom(hashSeed(seed));
  const body = pick(random, AVAILABLE_BODIES);
  const presetColor = pick(random, BODY_COLOR_NAMES);
  const color =
    random() < (options.customColorShare ?? 0.3)
      ? hslToHex(random() * 360, 0.72, 0.6)
      : presetColor;
  return {
    body,
    color,
    fill: "solid",
    eyes: BODY_EYES[body],
    eyeColor: pick(random, readableEyesForColor(color)),
  };
}

/** Choices a person can make for an agent's look. Unset choices keep the generated look. */
export interface AgentLookChoices {
  body?: AvatarBody;
  color?: BodyColorName;
}

/**
 * An agent's look: generated from its id, with the body and colour the owner chose. Agent
 * colours are always presets, so a settings screen can show the current choice.
 */
export function agentAvatarLook(seed: string, choices: AgentLookChoices = {}): AvatarConfig {
  const generated = generateAvatar(seed, { customColorShare: 0 });
  const body = choices.body ?? generated.body;
  const color = choices.color ?? generated.color;
  const eyeColor =
    color !== generated.color || body !== generated.body
      ? pick(seededRandom(hashSeed(`${seed}:eyes`)), readableEyesForColor(color))
      : generated.eyeColor;
  return {
    body,
    color,
    fill: generated.fill,
    eyes: BODY_EYES[body],
    eyeColor,
  };
}

/** Use the agent ID for its initial look or a fresh seed to shuffle it. */
export function generateAvatarCode(seed: string): string {
  return encodeAvatarCode(generateAvatar(seed, { customColorShare: 0 }));
}
