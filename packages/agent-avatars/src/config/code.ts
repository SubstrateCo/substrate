import {
  BODY_COLOR_NAMES,
  BODY_EYES,
  BODY_SLOTS,
  EYE_COLOR_NAMES,
  EYE_STYLES,
  FILLS,
  isBodyColorName,
  isEyeColorName,
  readableEyesForColor,
  type AvatarBody,
  type BodyColorName,
  type EyeColorName,
} from "./presets.ts";
import type { AvatarConfig } from "./resolve.ts";

/** Version `1` + five base-36 append-only preset indices (body, colour, fill, eyes, eye colour). */
const AVATAR_CODE_PATTERN = /^1[0-9a-z]{5}$/;
const SLOTS: readonly (readonly [keyof AvatarConfig, readonly (string | null)[]])[] = [
  ["body", BODY_SLOTS],
  ["color", BODY_COLOR_NAMES],
  ["fill", FILLS],
  ["eyes", EYE_STYLES],
  ["eyeColor", EYE_COLOR_NAMES],
];

/** Encodes a look made only of presets (no custom hex colours). */
export function encodeAvatarCode(config: AvatarConfig): string {
  return `1${SLOTS.map(([key, list]) => {
    const index = list.indexOf(config[key]);
    if (index < 0)
      throw new Error(`"${config[key]}" is not a preset and cannot be stored in a code.`);
    return index.toString(36);
  }).join("")}`;
}

const DECODED_CODE_CACHE_MAX = 256;
const decodedCodeCache = new Map<string, AvatarConfig>();

/** The look a code stores, or null when malformed or naming an unknown preset. */
export function decodeAvatarCode(code: string): AvatarConfig | null {
  const cached = decodedCodeCache.get(code);
  if (cached !== undefined) return cached;
  if (!AVATAR_CODE_PATTERN.test(code)) return null;
  const d = (i: number) => Number.parseInt(code.charAt(i), 36);
  const body = BODY_SLOTS[d(1)];
  const color = BODY_COLOR_NAMES[d(2)];
  const fill = FILLS[d(3)];
  const eyes = EYE_STYLES[d(4)];
  const eyeColor = EYE_COLOR_NAMES[d(5)];
  if (!body || !color || !fill) return null;
  if (!eyes || !eyeColor) return null;
  const decoded: AvatarConfig = Object.freeze({ body, color, fill, eyes, eyeColor });
  if (decodedCodeCache.size >= DECODED_CODE_CACHE_MAX) {
    decodedCodeCache.delete(decodedCodeCache.keys().next().value!);
  }
  decodedCodeCache.set(code, decoded);
  return decoded;
}

export const isAvatarCode = (value: string): boolean => decodeAvatarCode(value) !== null;

export interface AvatarChoices {
  body?: AvatarBody;
  color?: BodyColorName;
  eyeColor?: EyeColorName;
}

/** The eye colours that stay readable on a stored look's body. */
export function readableEyeColors(code: string): EyeColorName[] {
  const current = decodeAvatarCode(code);
  return current && isBodyColorName(current.color) ? [...readableEyesForColor(current.color)] : [];
}

/** Applies choices to a stored look, keeping the eyes readable on the chosen body colour. */
export function withAvatarChoices(code: string, choices: AvatarChoices): string | null {
  const current = decodeAvatarCode(code);
  if (!current) return null;
  const body = choices.body ?? current.body;
  const color = choices.color ?? current.color;
  const chosen = choices.eyeColor ?? current.eyeColor;
  const readable = isBodyColorName(color) ? readableEyesForColor(color) : undefined;
  const eyeColor =
    readable && (!isEyeColorName(chosen) || !readable.includes(chosen))
      ? (readable[0] ?? "ink")
      : chosen;
  return encodeAvatarCode({ body, color, fill: current.fill, eyes: BODY_EYES[body], eyeColor });
}
