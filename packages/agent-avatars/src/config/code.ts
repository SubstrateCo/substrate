import { contrastLuminance } from "../color/color.ts";
import {
  BODY_SLOTS,
  BODY_COLOR_NAMES,
  BODY_EYES,
  BODY_LUMINANCE,
  EYE_COLOR_NAMES,
  EYE_LUMINANCE,
  EYE_STYLES,
  FILLS,
  MIN_EYE_CONTRAST,
  READABLE_EYE_COLORS,
  isBodyColorName,
  isEyeColorName,
  type AvatarBody,
  type BodyColorName,
  type EyeColorName,
} from "./presets.ts";
import type { AvatarConfig } from "./resolve.ts";

/**
 * A look stored as a short code: a version character, then one base-36 character per choice,
 * each an index into a preset list. Example: `1a3f0c`.
 *
 * | Position | Choice     | List               |
 * | -------- | ---------- | ------------------ |
 * | 0        | version    | always `1`         |
 * | 1        | body       | `BODY_SLOTS`       |
 * | 2        | colour     | `BODY_COLOR_NAMES` |
 * | 3        | fill       | `FILLS`            |
 * | 4        | eyes       | `EYE_STYLES`       |
 * | 5        | eye colour | `EYE_COLOR_NAMES`  |
 *
 * Preset slots are append-only and must never be reused.
 * A new layout needs a new version character.
 */
const AVATAR_CODE_PATTERN = /^1[0-9a-z]{5}$/;

function digit(list: readonly (string | null)[], value: string): string {
  const index = list.indexOf(value);
  if (index < 0) throw new Error(`"${value}" is not a preset and cannot be stored in a code.`);
  return index.toString(36);
}

function at<T>(list: readonly T[], code: string, position: number): T | undefined {
  return list[Number.parseInt(code.charAt(position), 36)];
}

/** Encodes a look made only of presets (no custom hex colours). */
export function encodeAvatarCode(config: AvatarConfig): string {
  return `1${digit(BODY_SLOTS, config.body)}${digit(BODY_COLOR_NAMES, config.color)}${digit(FILLS, config.fill)}${digit(EYE_STYLES, config.eyes)}${digit(EYE_COLOR_NAMES, config.eyeColor)}`;
}

const DECODED_CODE_CACHE_MAX = 256;
const decodedCodeCache = new Map<string, AvatarConfig>();

/** The look a code stores, or null when the code is malformed or names an unknown preset. */
export function decodeAvatarCode(code: string): AvatarConfig | null {
  const cached = decodedCodeCache.get(code);
  if (cached !== undefined) return cached;
  if (!AVATAR_CODE_PATTERN.test(code)) return null;
  const body = at(BODY_SLOTS, code, 1);
  const color = at(BODY_COLOR_NAMES, code, 2);
  const fill = at(FILLS, code, 3);
  const eyes = at(EYE_STYLES, code, 4);
  const eyeColor = at(EYE_COLOR_NAMES, code, 5);
  if (!body || !color || !fill) return null;
  if (!eyes || !eyeColor) return null;
  const decoded: AvatarConfig = Object.freeze({ body, color, fill, eyes, eyeColor });
  if (decodedCodeCache.size >= DECODED_CODE_CACHE_MAX) {
    const oldest = decodedCodeCache.keys().next().value;
    if (oldest !== undefined) decodedCodeCache.delete(oldest);
  }
  decodedCodeCache.set(code, decoded);
  return decoded;
}

export function isAvatarCode(value: string): boolean {
  return decodeAvatarCode(value) !== null;
}

export interface AvatarChoices {
  body?: AvatarBody;
  color?: BodyColorName;
  eyeColor?: EyeColorName;
}

/** The eye colours that stay readable on a stored look's body. */
export function readableEyeColors(code: string): EyeColorName[] {
  const current = decodeAvatarCode(code);
  if (!current || !isBodyColorName(current.color)) return [];
  return [...READABLE_EYE_COLORS[current.color]];
}

/**
 * Applies a person's choices to a stored look and returns the new code. When the choices would
 * hide the eyes, the eyes take the first readable eye colour, so every device computes the same
 * code.
 */
export function withAvatarChoices(code: string, choices: AvatarChoices): string | null {
  const current = decodeAvatarCode(code);
  if (!current) return null;
  const body = choices.body ?? current.body;
  const color = choices.color ?? current.color;
  let eyeColor = choices.eyeColor ?? current.eyeColor;
  if (isBodyColorName(color)) {
    const surface = BODY_LUMINANCE[color];
    if (
      !isEyeColorName(eyeColor) ||
      contrastLuminance(EYE_LUMINANCE[eyeColor], surface) < MIN_EYE_CONTRAST
    ) {
      eyeColor = READABLE_EYE_COLORS[color][0] ?? "ink";
    }
  }
  return encodeAvatarCode({
    body,
    color,
    fill: current.fill,
    eyes: BODY_EYES[body],
    eyeColor,
  });
}
