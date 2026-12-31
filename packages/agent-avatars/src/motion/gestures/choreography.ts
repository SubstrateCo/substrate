import type { AmbientLevel, Mood, World } from "../../config/presets.ts";
import type { Pose } from "../pose.ts";
import type { Motion } from "./gestures.ts";

const INTO: Record<Mood, Motion | null> = {
  waiting: "settle",
  listening: "settle",
  thinking: "settle",
  working: "settle",
  searching: "settle",
  reading: "settle",
  writing: "settle",
  focused: "settle",
  happy: "spinBounce",
  love: "spinBounce",
  surprised: null,
  confused: "settle",
  sorry: "slump",
  dizzy: "spinDizzy",
  drowsy: null,
  asleep: null,
};

export function transitionMotion(from: Mood, to: Mood, ambient: AmbientLevel): Motion | null {
  if (from === "drowsy" || from === "asleep") return null;
  if (ambient !== "lively" && (to === "happy" || to === "love")) return "settle";
  return INTO[to];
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
  happy: {
    every: [4, 8],
    picks: [{ motion: "spinBounce" }, { motion: "wink" }],
  },
  love: { every: [5, 9], picks: [{ motion: "wiggle" }] },
  confused: {
    every: [2.6, 4.2],
    picks: [
      { kick: { channel: "roll", velocity: 1.4 } },
      { kick: { channel: "roll", velocity: -1.4 } },
    ],
  },
};

/** `own` is a body's own ambient set. It replaces the shared set for the moods it names. */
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

function isSubtle(pick: AmbientPick): boolean {
  return !("motion" in pick) || !BIG_MOTIONS.has(pick.motion);
}

export function pickAmbient(
  mood: Mood,
  world: World,
  level: AmbientLevel,
  random: () => number,
  own?: Partial<Record<Mood, Ambient>>,
): AmbientPick | null {
  const ambient = own?.[mood] ?? AMBIENT[mood];
  if (!ambient || level === "off") return null;
  const primary = ambient.picks;
  const extra = world === "space" ? ambient.space : undefined;
  const total = primary.length + (extra?.length ?? 0);
  const at = (i: number) => (i < primary.length ? primary[i]! : extra![i - primary.length]!);

  if (level !== "subtle") {
    const index = Math.floor(random() * total);
    return total === 0 ? null : at(index);
  }

  let count = 0;
  for (let i = 0; i < total; i++) {
    if (isSubtle(at(i))) count++;
  }
  let index = Math.floor(random() * count);
  if (count === 0) return null;
  for (let i = 0; i < total; i++) {
    const pick = at(i);
    if (isSubtle(pick)) {
      if (index === 0) return pick;
      index--;
    }
  }
  return null;
}
