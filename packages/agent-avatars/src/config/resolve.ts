import { isHexColor, type HexColor } from "./color.ts";
import {
  AVAILABLE_BODIES,
  BODY_COLORS,
  EYE_COLORS,
  EYE_STYLES,
  FILLS,
  isBodyColorName,
  isEyeColorName,
  type AvatarBody,
  type AvatarFill,
  type BodyColorName,
  type EyeColorName,
  type EyeStyle,
} from "./presets.ts";

/** Avatar settings. Unknown values fall back to `DEFAULT_CONFIG` via `resolveConfig`. */
export type AvatarConfig = {
  body: AvatarBody;
  color: BodyColorName | HexColor;
  fill: AvatarFill;
  eyes: EyeStyle;
  eyeColor: EyeColorName | HexColor;
};

export const DEFAULT_CONFIG: AvatarConfig = {
  body: "squircle",
  color: "#3d4b5e",
  fill: "solid",
  eyes: "tall",
  eyeColor: "#FFFFFF",
};

const pick = <T extends string>(v: T | undefined, list: readonly T[], fallback: T): T =>
  v !== undefined && list.includes(v) ? v : fallback;

const color = <T extends string>(
  v: T | HexColor | undefined,
  isPreset: (s: string) => s is T,
  fallback: T | HexColor,
): T | HexColor =>
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Guard preset/RegExp checks against non-string runtime inputs that coerce via ToString.
  typeof v === "string" && (isPreset(v) || isHexColor(v)) ? v : fallback;

/** Fills in defaults and drops invalid values. */
export function resolveConfig(input: Partial<AvatarConfig>): AvatarConfig {
  return {
    body: pick(input.body, AVAILABLE_BODIES, DEFAULT_CONFIG.body),
    color: color(input.color, isBodyColorName, DEFAULT_CONFIG.color),
    fill: pick(input.fill, FILLS, DEFAULT_CONFIG.fill),
    eyes: pick(input.eyes, EYE_STYLES, DEFAULT_CONFIG.eyes),
    eyeColor: color(input.eyeColor, isEyeColorName, DEFAULT_CONFIG.eyeColor),
  };
}

export type Palette = { body: HexColor; eye: HexColor };

export const resolvePalette = ({
  color: c,
  eyeColor: e,
}: Pick<AvatarConfig, "color" | "eyeColor">): Palette => ({
  body: isBodyColorName(c) ? BODY_COLORS[c] : c,
  eye: isEyeColorName(e) ? EYE_COLORS[e] : e,
});
