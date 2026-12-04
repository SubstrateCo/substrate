import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import type { MeetingMediaController } from "../media/controller";
import type { AudioEnergySample } from "../media/types";

const IDLE_CALL_THRESHOLD_MS = 10 * 60_000;
const IDLE_CALL_PROMPT_MS = 60_000;
const AUDIBLE_RMS_THRESHOLD = 0.02;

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

export function useIdleCallGuard(
  controller: MeetingMediaController,
  enabled: boolean,
  onExpire: () => void,
) {
  const [state, setState] = useState<IdleCallState>({ phase: "active", lastActivityAt: 0 });
  const current = useRef(state);
  const busy = useRef(false);
  const apply = useCallback((event: IdleCallEvent) => {
    const next = idleCallReducer(current.current, event);
    current.current = next;
    setState(next);
    return next;
  }, []);
  const expire = useEffectEvent(onExpire);
  useEffect(() => {
    apply({ type: "reset", now: Date.now() });
    if (!enabled) return;
    let stopped = false;
    let previous: AudioEnergySample[] = [];
    const sample = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const next = await controller.sampleAudioEnergy();
        if (stopped) return;
        const before = current.current.phase;
        const after = apply({
          type: "sample",
          audible: hasAudibleAudio(previous, next),
          now: Date.now(),
        }).phase;
        previous = next;
        if (before !== "expired" && after === "expired") expire();
      } finally {
        busy.current = false;
      }
    };
    void sample();
    const timer = setInterval(() => void sample(), 5_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [apply, controller, enabled]);
  const stay = useCallback(() => {
    apply({ type: "stay", now: Date.now() });
  }, [apply]);
  return {
    prompt: enabled && state.phase === "prompt" ? { deadline: state.deadline } : null,
    stay,
  };
}
