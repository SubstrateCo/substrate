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

/** What the meeting shows of the idle state: the prompt's deadline, or nothing. */
export function idlePromptDeadline(state: IdleCallState) {
  return state.phase === "prompt" ? state.deadline : null;
}

/**
 * Samples the call's audio every 5 s, one sample at a time, until stopped. It is outside the hook
 * because its `try/finally` and reassigned values stop the React Compiler.
 */
function sampleAudio(
  controller: Pick<MeetingMediaController, "sampleAudioEnergy">,
  busy: { current: boolean },
  onSample: (audible: boolean) => void,
) {
  let stopped = false;
  let previous: AudioEnergySample[] = [];
  const sample = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await controller.sampleAudioEnergy();
      if (stopped) return;
      const audible = hasAudibleAudio(previous, next);
      previous = next;
      onSample(audible);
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
}

export function useIdleCallGuard(
  controller: Pick<MeetingMediaController, "sampleAudioEnergy">,
  enabled: boolean,
  onExpire: () => void,
) {
  // The full state lives in the ref. Only the deadline renders, so an audible sample every 5 s,
  // which moves the last activity time, does not re-render the meeting.
  const current = useRef<IdleCallState>({ phase: "active", lastActivityAt: 0 });
  const [deadline, setDeadline] = useState<number | null>(null);
  const busy = useRef(false);
  const apply = useCallback((event: IdleCallEvent) => {
    const next = idleCallReducer(current.current, event);
    current.current = next;
    setDeadline(idlePromptDeadline(next));
    return next;
  }, []);
  const expire = useEffectEvent(onExpire);
  useEffect(() => {
    apply({ type: "reset", now: Date.now() });
    if (!enabled) return;
    return sampleAudio(controller, busy, (audible) => {
      const before = current.current.phase;
      const after = apply({ type: "sample", audible, now: Date.now() }).phase;
      if (before !== "expired" && after === "expired") expire();
    });
  }, [apply, controller, enabled]);
  const stay = useCallback(() => {
    apply({ type: "stay", now: Date.now() });
  }, [apply]);
  return {
    prompt: enabled && deadline !== null ? { deadline } : null,
    stay,
  };
}
