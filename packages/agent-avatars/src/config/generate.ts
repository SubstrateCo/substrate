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

export interface AgentLookChoices {
  body?: AvatarBody;
  color?: BodyColorName;
}

const pick = <T>(random: () => number, list: readonly T[]): T =>
  list[Math.floor(random() * list.length)]!;

/** Deterministic avatar look for a seed, with readable eyes on the chosen body colour. */
export function generateAvatar(seed: string | number, options: GenerateOptions = {}): AvatarConfig {
  const random = seededRandom(hashSeed(seed));
  const body = pick(random, AVAILABLE_BODIES);
  const preset = pick(random, BODY_COLOR_NAMES);
  const color =
    random() < (options.customColorShare ?? 0.3) ? hslToHex(random() * 360, 0.72, 0.6) : preset;
  return {
    body,
    color,
    fill: "solid",
    eyes: BODY_EYES[body],
    eyeColor: pick(random, readableEyesForColor(color)),
  };
}

/** Generated preset-colour look for an agent id, with optional owner overrides. */
export function agentAvatarLook(seed: string, choices: AgentLookChoices = {}): AvatarConfig {
  const generated = generateAvatar(seed, { customColorShare: 0 });
  const body = choices.body ?? generated.body;
  const color = choices.color ?? generated.color;
  return {
    body,
    color,
    fill: generated.fill,
    eyes: BODY_EYES[body],
    eyeColor:
      color !== generated.color || body !== generated.body
        ? pick(seededRandom(hashSeed(`${seed}:eyes`)), readableEyesForColor(color))
        : generated.eyeColor,
  };
}

/** Use the agent ID for its initial look or a fresh seed to shuffle it. */
export const generateAvatarCode = (seed: string): string =>
  encodeAvatarCode(generateAvatar(seed, { customColorShare: 0 }));
