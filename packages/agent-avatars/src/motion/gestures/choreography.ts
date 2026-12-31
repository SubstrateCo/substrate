import type { AmbientLevel, Mood, World } from "../../config/presets.ts";
import type { Pose } from "../pose.ts";
import type { Motion } from "./gestures.ts";

const INTO: Partial<Record<Mood, Motion | null>> = {
  happy: "spinBounce",
  love: "spinBounce",
  sorry: "slump",
  dizzy: "spinDizzy",
  surprised: null,
  drowsy: null,
  asleep: null,
};

export function transitionMotion(from: Mood, to: Mood, ambient: AmbientLevel): Motion | null {
  if (from === "drowsy" || from === "asleep") return null;
  if (ambient !== "lively" && (to === "happy" || to === "love")) return "settle";
  return INTO[to] === undefined ? "settle" : INTO[to];
}

export interface Kick {
  channel: keyof Pose;
  velocity: number;
}

type AmbientPick = { motion: Motion } | { kick: Kick };

export interface Ambient {
  every: readonly [number, number];
  picks: readonly AmbientPick[];
  space?: readonly AmbientPick[];
}

const AMBIENT: Partial<Record<Mood, Ambient>> = {
  waiting: {
    every: [6, 12],
    picks: [{ motion: "wink" }, { motion: "lookAround" }, { motion: "lookAround" }],
    space: [{ motion: "swoop" }, { motion: "flip" }],
  },
  listening: { every: [4, 7], picks: [{ motion: "nod" }] },
  searching: { every: [4, 7], picks: [{ motion: "spin" }] },
  working: { every: [6, 9], picks: [{ motion: "spin" }], space: [{ motion: "flip" }] },
  happy: { every: [4, 8], picks: [{ motion: "spinBounce" }, { motion: "wink" }] },
  love: { every: [5, 9], picks: [{ motion: "wiggle" }] },
  confused: {
    every: [2.6, 4.2],
    picks: [
      { kick: { channel: "roll", velocity: 1.4 } },
      { kick: { channel: "roll", velocity: -1.4 } },
    ],
  },
};

export function ambientDelay(
  mood: Mood,
  random: () => number,
  own?: Partial<Record<Mood, Ambient>>,
): number {
  const ambient = own?.[mood] ?? AMBIENT[mood];
  if (!ambient) return 8;
  const [min, max] = ambient.every;
  return min + random() * (max - min);
}

export const BIG_MOTIONS: ReadonlySet<Motion> = new Set([
  "spin",
  "spinBounce",
  "swoop",
  "orbit",
  "flip",
]);

const isSubtle = (pick: AmbientPick) => !("motion" in pick) || !BIG_MOTIONS.has(pick.motion);

export function pickAmbient(
  mood: Mood,
  world: World,
  level: AmbientLevel,
  random: () => number,
  own?: Partial<Record<Mood, Ambient>>,
): AmbientPick | null {
  const ambient = own?.[mood] ?? AMBIENT[mood];
  if (!ambient || level === "off") return null;
  const all =
    world === "space" && ambient.space ? [...ambient.picks, ...ambient.space] : ambient.picks;
  const list = level === "subtle" ? all.filter(isSubtle) : all;
  const index = Math.floor(random() * list.length);
  return list[index] ?? null;
}
