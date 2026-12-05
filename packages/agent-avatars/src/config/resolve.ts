import { HEX_COLOR } from "../color/color.ts";
import {
  BODIES,
  BODY_COLOR_NAMES,
  BODY_COLORS,
  EYE_COLOR_NAMES,
  EYE_COLORS,
  EYE_STYLES,
  FILLS,
  isBodyColorName,
  isEyeColorName,
  type AvatarBody,
} from "./presets.ts";
import { z } from "zod";

const hexColor = z.string().regex(HEX_COLOR);

/**
 * Avatar settings. Parse stored or user-supplied settings with this schema: unknown values fall
 * back to the defaults, so a bad setting never breaks rendering.
 */
export const avatarConfigSchema = z.object({
  body: z
    .enum(BODIES)
    .catch("squircle")
    .transform((body): AvatarBody => (body === "lumen" ? "circle" : body)),
  /** A `BODY_COLORS` name or a hex colour. */
  color: z.union([z.enum(BODY_COLOR_NAMES), hexColor]).catch("slate"),
  /** Accepted from stored looks; flat rendering uses only `color`. */
  secondaryColor: hexColor.optional().catch(undefined),
  fill: z.enum(FILLS).catch("solid"),
  eyes: z.enum(EYE_STYLES).catch("tall"),
  /** An `EYE_COLORS` name or a hex colour. */
  eyeColor: z.union([z.enum(EYE_COLOR_NAMES), hexColor]).catch("white"),
});

export type AvatarConfig = z.infer<typeof avatarConfigSchema>;

export const DEFAULT_CONFIG: AvatarConfig = avatarConfigSchema.parse({});

/** Fills in defaults and drops invalid values. */
export function resolveConfig(input: Partial<AvatarConfig>): AvatarConfig {
  return avatarConfigSchema.parse(input);
}

export interface Palette {
  /** Flat body color. Both endpoints are equal, including for stored gradient looks. */
  from: string;
  to: string;
  eye: string;
}

export function resolvePalette(config: AvatarConfig): Palette {
  const color = isBodyColorName(config.color) ? BODY_COLORS[config.color].solid : config.color;
  const eye = isEyeColorName(config.eyeColor) ? EYE_COLORS[config.eyeColor] : config.eyeColor;
  return { from: color, to: color, eye };
}

export function eyeSurfaceColors(config: AvatarConfig): string[] {
  const palette = resolvePalette(config);
  return [palette.from];
}
