import { contrastLuminance, luminance } from "../color/color.ts";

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

export const BODY_EYES: Record<AvatarBody, EyeStyle> = {
  circle: "round",
  squircle: "tall",
  pill: "tall",
  blob: "curious",
  drop: "round",
  hexagon: "square",
  prism: "round",
  heart: "round",
  snowflake: "round",
  crystal: "tall",
  cloud: "wide",
  star: "round",
  clover: "round",
  shield: "tall",
  flower: "round",
  egg: "round",
  diamond: "square",
  gear: "round",
  ghost: "tall",
};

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

/**
 * How much the avatar does unprompted: `lively` spins and flies, `subtle` only winks, glances
 * and nods (good for dense lists), `off` does nothing it is not asked to.
 */
export const AMBIENT_LEVELS = ["lively", "subtle", "off"] as const;
export type AmbientLevel = (typeof AMBIENT_LEVELS)[number];

export const BODY_COLOR_NAMES = [
  "slate",
  "ink",
  "ocean",
  "teal",
  "moss",
  "lemon",
  "sunset",
  "rose",
  "plum",
  "clay",
  "cloud",
] as const;
export type BodyColorName = (typeof BODY_COLOR_NAMES)[number];

/** Flat body colours. */
export const BODY_COLORS: Record<BodyColorName, string> = {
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
};

export const EYE_COLOR_NAMES = ["white", "cream", "mint", "sky", "amber", "ink"] as const;
export type EyeColorName = (typeof EYE_COLOR_NAMES)[number];

export const EYE_COLORS: Record<EyeColorName, string> = {
  white: "#ffffff",
  cream: "#fff3d6",
  mint: "#c8ffe8",
  sky: "#d2eaff",
  amber: "#ffd166",
  ink: "#15171c",
};

const BODY_COLOR_NAME_SET: ReadonlySet<string> = new Set(BODY_COLOR_NAMES);
const EYE_COLOR_NAME_SET: ReadonlySet<string> = new Set(EYE_COLOR_NAMES);

export function isBodyColorName(value: string): value is BodyColorName {
  return BODY_COLOR_NAME_SET.has(value);
}

export function isEyeColorName(value: string): value is EyeColorName {
  return EYE_COLOR_NAME_SET.has(value);
}

export const MIN_EYE_CONTRAST = 3;

export const BODY_LUMINANCE: Record<BodyColorName, number> = {
  slate: luminance(BODY_COLORS.slate),
  ink: luminance(BODY_COLORS.ink),
  ocean: luminance(BODY_COLORS.ocean),
  teal: luminance(BODY_COLORS.teal),
  moss: luminance(BODY_COLORS.moss),
  lemon: luminance(BODY_COLORS.lemon),
  sunset: luminance(BODY_COLORS.sunset),
  rose: luminance(BODY_COLORS.rose),
  plum: luminance(BODY_COLORS.plum),
  clay: luminance(BODY_COLORS.clay),
  cloud: luminance(BODY_COLORS.cloud),
};

export const EYE_LUMINANCE: Record<EyeColorName, number> = {
  white: luminance(EYE_COLORS.white),
  cream: luminance(EYE_COLORS.cream),
  mint: luminance(EYE_COLORS.mint),
  sky: luminance(EYE_COLORS.sky),
  amber: luminance(EYE_COLORS.amber),
  ink: luminance(EYE_COLORS.ink),
};

function readableEyesForBody(bodyColor: BodyColorName): readonly EyeColorName[] {
  const surface = BODY_LUMINANCE[bodyColor];
  return EYE_COLOR_NAMES.filter(
    (eyeColor) => contrastLuminance(EYE_LUMINANCE[eyeColor], surface) >= MIN_EYE_CONTRAST,
  );
}

export const READABLE_EYE_COLORS: Record<BodyColorName, readonly EyeColorName[]> = {
  slate: readableEyesForBody("slate"),
  ink: readableEyesForBody("ink"),
  ocean: readableEyesForBody("ocean"),
  teal: readableEyesForBody("teal"),
  moss: readableEyesForBody("moss"),
  lemon: readableEyesForBody("lemon"),
  sunset: readableEyesForBody("sunset"),
  rose: readableEyesForBody("rose"),
  plum: readableEyesForBody("plum"),
  clay: readableEyesForBody("clay"),
  cloud: readableEyesForBody("cloud"),
};
