export type { HexColor } from "./color.ts";
export {
  decodeAvatarCode,
  encodeAvatarCode,
  isAvatarCode,
  readableEyeColors,
  withAvatarChoices,
  type AvatarChoices,
} from "./code.ts";
export {
  agentAvatarLook,
  generateAvatar,
  generateAvatarCode,
  type AgentLookChoices,
  type GenerateOptions,
} from "./generate.ts";
export { DEFAULT_CONFIG, type AvatarConfig } from "./resolve.ts";
export {
  AMBIENT_LEVELS,
  AVAILABLE_BODIES,
  AVAILABLE_GESTURES,
  BODY_COLOR_NAMES,
  BODY_COLORS,
  BODY_EYES,
  EYE_COLOR_NAMES,
  EYE_COLORS,
  EYE_STYLES,
  MOODS,
  WORLDS,
  type AmbientLevel,
  type AvatarBody,
  type AvatarFill,
  type BodyColorName,
  type EyeColorName,
  type EyeStyle,
  type Gesture,
  type Mood,
  type World,
} from "./presets.ts";
