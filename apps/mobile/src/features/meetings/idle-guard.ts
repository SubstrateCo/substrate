import {
  idleCallReducer,
  idlePromptDeadline,
  sampleAudio,
  type IdleCallEvent,
  type IdleCallState,
} from "@substrate/contracts/meetings/media/idle";
import type { AudioEnergySample } from "@substrate/contracts/meetings/media/types";

/**
 * Ends a call nobody speaks in. It samples the call's audio every 5 s; after ten silent minutes it
 * asks whether the person is still there, and leaves a minute later. Only the prompt's deadline
 * is observable, so a sample does not re-render the call.
 */
export function createIdleGuard(
  media: { sampleAudioEnergy(): Promise<AudioEnergySample[]> },
  onExpire: () => void,
) {
  let state: IdleCallState = { phase: "active", lastActivityAt: 0 };
  let deadline: number | null = null;
  const busy = { current: false };
  const listeners = new Set<() => void>();
  const apply = (event: IdleCallEvent) => {
    state = idleCallReducer(state, event);
    const next = idlePromptDeadline(state);
    if (next !== deadline) {
      deadline = next;
      for (const listener of listeners) listener();
    }
    return state.phase;
  };
  return {
    getDeadline: () => deadline,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Starts sampling; the returned function stops it. */
    start() {
      apply({ type: "reset", now: Date.now() });
      return sampleAudio(media, busy, (audible) => {
        const before = state.phase;
        if (
          apply({ type: "sample", audible, now: Date.now() }) === "expired" &&
          before !== "expired"
        )
          onExpire();
      });
    },
    stay: () => void apply({ type: "stay", now: Date.now() }),
  };
}
