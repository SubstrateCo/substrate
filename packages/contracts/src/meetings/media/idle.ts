import type { AudioEnergySample } from "./types.ts";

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
export function sampleAudio(
  controller: { sampleAudioEnergy(): Promise<AudioEnergySample[]> },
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

/**
 * Sends a heartbeat every 5 s, one at a time, until stopped. It is outside the session because
 * its `try/finally` and reassigned flags stop the React Compiler from memoising the component.
 */
export function startHeartbeat(
  controller: { heartbeat(): Promise<void> },
  handlers: { onSuccess: () => void; onFailure: (cause: Error, failures: number) => void },
) {
  let stopped = false;
  let busy = false;
  let failures = 0;
  const heartbeat = async () => {
    if (busy) return;
    busy = true;
    try {
      await controller.heartbeat();
      failures = 0;
      if (!stopped) handlers.onSuccess();
    } catch (failure) {
      if (stopped) return;
      handlers.onFailure(
        failure instanceof Error ? failure : new Error("The meeting connection was interrupted."),
        ++failures,
      );
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => {
    void heartbeat();
  }, 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
