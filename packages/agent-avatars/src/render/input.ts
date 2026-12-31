import {
  AMBIENT_LEVELS,
  MOODS,
  WORLDS,
  type AmbientLevel,
  type AvatarBody,
  type EyeStyle,
  type Mood,
  type World,
} from "../config/presets.ts";
import type { ControllerInput } from "../motion/controller.ts";

interface InputOptions {
  mood: Mood;
  body: AvatarBody;
  eyes: EyeStyle;
  world: World;
  ambient: AmbientLevel;
  sleepAfter: number;
  drowsyFor: number;
  speaking: boolean;
  level: number | undefined;
}

const MOOD_SET: ReadonlySet<Mood> = new Set(MOODS);
const WORLD_SET: ReadonlySet<World> = new Set(WORLDS);
const AMBIENT_LEVEL_SET: ReadonlySet<AmbientLevel> = new Set(AMBIENT_LEVELS);

export function controllerInput(options: InputOptions): ControllerInput {
  return {
    mood: MOOD_SET.has(options.mood) ? options.mood : "waiting",
    body: options.body,
    eyes: options.eyes,
    world: WORLD_SET.has(options.world) ? options.world : "floor",
    ambient: AMBIENT_LEVEL_SET.has(options.ambient) ? options.ambient : "lively",
    sleepAfter: options.sleepAfter,
    drowsyFor: options.drowsyFor,
    speaking: options.speaking,
    level: options.level ?? null,
  };
}
