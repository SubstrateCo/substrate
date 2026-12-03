import type { AudioEnergySample } from "./media";

export const IDLE_CALL_THRESHOLD_MS = 10 * 60_000;
export const IDLE_CALL_PROMPT_MS = 60_000;
export const AUDIBLE_RMS_THRESHOLD = 0.02;

export function hasAudibleAudio(
  previous: readonly AudioEnergySample[],
  next: readonly AudioEnergySample[],
): boolean {
  const byId = new Map(previous.map((sample) => [sample.id, sample]));
  return next.some((sample) => {
    const before = byId.get(sample.id);
    if (!before) return false;
    const duration = sample.duration - before.duration;
    const energy = sample.energy - before.energy;
    if (duration <= 0 || energy < 0) return false;
    return Math.sqrt(energy / duration) >= AUDIBLE_RMS_THRESHOLD;
  });
}

export type IdleCallState =
  | { phase: "active"; lastActivityAt: number }
  | { phase: "prompt"; deadline: number }
  | { phase: "expired" };

export type IdleCallEvent =
  | { type: "sample"; audible: boolean; now: number }
  | { type: "stay"; now: number }
  | { type: "reset"; now: number };

export function idleCallReducer(state: IdleCallState, event: IdleCallEvent): IdleCallState {
  if (event.type === "reset") return { phase: "active", lastActivityAt: event.now };
  if (state.phase === "expired") return state;
  if (event.type === "stay")
    return state.phase === "prompt" ? { phase: "active", lastActivityAt: event.now } : state;
  if (event.audible) return { phase: "active", lastActivityAt: event.now };
  if (state.phase === "active")
    return event.now - state.lastActivityAt >= IDLE_CALL_THRESHOLD_MS
      ? { phase: "prompt", deadline: event.now + IDLE_CALL_PROMPT_MS }
      : state;
  return event.now >= state.deadline ? { phase: "expired" } : state;
}
