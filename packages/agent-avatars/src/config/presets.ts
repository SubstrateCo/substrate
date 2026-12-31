import { contrast, type HexColor } from "./color.ts";

export const BODY_SLOTS = [
  "circle",
  "squircle",
  "pill",
  "blob",
  "drop",
  "hexagon",
  "prism",
  null, // Reserved: stored codes use the index as the body digit.
  "heart",
  "snowflake",
  "crystal",
  "cloud",
  "star",
  "clover",
  "shield",
  "flower",
  "egg",
  "diamond",
  "gear",
  "ghost",
] as const;
export const AVAILABLE_BODIES = BODY_SLOTS.filter((body) => body !== null);
export type AvatarBody = (typeof AVAILABLE_BODIES)[number];

export const EYE_STYLES = ["round", "tall", "wide", "dot", "square", "curious"] as const;
export type EyeStyle = (typeof EYE_STYLES)[number];

const NON_ROUND_EYES: Partial<Record<AvatarBody, EyeStyle>> = {
  squircle: "tall",
  pill: "tall",
  blob: "curious",
  hexagon: "square",
  crystal: "tall",
  cloud: "wide",
  shield: "tall",
  diamond: "square",
  ghost: "tall",
};
// SAFETY: AVAILABLE_BODIES covers every key of AvatarBody, so every key is populated.
export const BODY_EYES = Object.fromEntries(
  AVAILABLE_BODIES.map((body) => [body, NON_ROUND_EYES[body] ?? "round"]),
) as Record<AvatarBody, EyeStyle>;

export const FILLS = ["gradient", "solid"] as const;
export type AvatarFill = (typeof FILLS)[number];

export const MOODS = [
  "waiting",
  "listening",
  "thinking",
  "working",
  "searching",
  "reading",
  "writing",
  "focused",
  "happy",
  "love",
  "surprised",
  "confused",
  "sorry",
  "dizzy",
  "drowsy",
  "asleep",
] as const;
export type Mood = (typeof MOODS)[number];

const GESTURES = [
  "nod",
  "shake",
  "wink",
  "jump",
  "wiggle",
  "peek",
  "spin",
  "bounce",
  "flip",
  "swoop",
  "orbit",
] as const;
export type Gesture = (typeof GESTURES)[number];
export const AVAILABLE_GESTURES = GESTURES.filter((gesture) => gesture !== "orbit");

/** `floor` stands the avatar on a surface with a shadow; `space` floats it in 3D. */
export const WORLDS = ["floor", "space"] as const;
export type World = (typeof WORLDS)[number];

/** `lively` spins and flies, `subtle` only winks, glances and nods, `off` stays still. */
export const AMBIENT_LEVELS = ["lively", "subtle", "off"] as const;
export type AmbientLevel = (typeof AMBIENT_LEVELS)[number];

/** Flat body colours. Append-only: stored codes index `BODY_COLOR_NAMES`. */
export const BODY_COLORS = {
  slate: "#3d4b5e",
  ink: "#1d1d22",
  ocean: "#2f6fe4",
  teal: "#16a39a",
  moss: "#5c9a3f",
  lemon: "#f7c440",
  sunset: "#f4725c",
  rose: "#ec6a9e",
  plum: "#8458e6",
  clay: "#c96c42",
  cloud: "#eef1f6",
} as const;
export type BodyColorName = keyof typeof BODY_COLORS;
export const BODY_COLOR_NAMES: readonly BodyColorName[] =
  Object.keys(BODY_COLORS).filter(isBodyColorName);

export const EYE_COLORS = {
  white: "#ffffff",
  cream: "#fff3d6",
  mint: "#c8ffe8",
  sky: "#d2eaff",
  amber: "#ffd166",
  ink: "#15171c",
} as const;
export type EyeColorName = keyof typeof EYE_COLORS;
export const EYE_COLOR_NAMES: readonly EyeColorName[] =
  Object.keys(EYE_COLORS).filter(isEyeColorName);

export function isBodyColorName(value: string): value is BodyColorName {
  return Object.hasOwn(BODY_COLORS, value);
}
export function isEyeColorName(value: string): value is EyeColorName {
  return Object.hasOwn(EYE_COLORS, value);
}

const readableByBody: Partial<Record<BodyColorName, readonly EyeColorName[]>> = {};

export function readableEyesForColor(color: BodyColorName | HexColor): readonly EyeColorName[] {
  const compute = (hex: HexColor) =>
    EYE_COLOR_NAMES.filter((name) => contrast(EYE_COLORS[name], hex) >= 3);
  return isBodyColorName(color)
    ? (readableByBody[color] ??= compute(BODY_COLORS[color]))
    : compute(color);
}
