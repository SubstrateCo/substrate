import { HEX_COLOR } from "../color/color.ts";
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
  type EyeStyle,
} from "./presets.ts";

/**
 * Avatar settings. Resolve stored or user-supplied settings with `resolveConfig`: unknown values
 * fall back to the defaults, so a bad setting never breaks rendering.
 */
export type AvatarConfig = {
  body: AvatarBody;
  /** A `BODY_COLORS` name or a hex colour. */
  color: string;
  fill: AvatarFill;
  eyes: EyeStyle;
  /** An `EYE_COLORS` name or a hex colour. */
  eyeColor: string;
};

export const DEFAULT_CONFIG: AvatarConfig = {
  body: "squircle",
  color: "slate",
  fill: "solid",
  eyes: "tall",
  eyeColor: "white",
};

const BODY_SET: ReadonlySet<string> = new Set(AVAILABLE_BODIES);
const FILL_SET: ReadonlySet<string> = new Set(FILLS);
const EYE_STYLE_SET: ReadonlySet<string> = new Set(EYE_STYLES);

function isHexColor(value: string): boolean {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Guard RegExp.test against non-string runtime inputs that coerce via ToString.
  return typeof value === "string" && HEX_COLOR.test(value);
}

function resolveColor(value: string | undefined): string {
  return value !== undefined && (isBodyColorName(value) || isHexColor(value))
    ? value
    : DEFAULT_CONFIG.color;
}

function resolveEyeColor(value: string | undefined): string {
  return value !== undefined && (isEyeColorName(value) || isHexColor(value))
    ? value
    : DEFAULT_CONFIG.eyeColor;
}

/** Fills in defaults and drops invalid values. */
export function resolveConfig(input: Partial<AvatarConfig>): AvatarConfig {
  return {
    body: input.body !== undefined && BODY_SET.has(input.body) ? input.body : DEFAULT_CONFIG.body,
    color: resolveColor(input.color),
    fill: input.fill !== undefined && FILL_SET.has(input.fill) ? input.fill : DEFAULT_CONFIG.fill,
    eyes:
      input.eyes !== undefined && EYE_STYLE_SET.has(input.eyes) ? input.eyes : DEFAULT_CONFIG.eyes,
    eyeColor: resolveEyeColor(input.eyeColor),
  };
}

export interface Palette {
  body: string;
  eye: string;
}

export function resolvePalette(config: AvatarConfig): Palette {
  const body = isBodyColorName(config.color) ? BODY_COLORS[config.color] : config.color;
  const eye = isEyeColorName(config.eyeColor) ? EYE_COLORS[config.eyeColor] : config.eyeColor;
  return { body, eye };
}
