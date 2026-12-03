import { useCallback, useEffect, useReducer, useRef } from "react";

import { hasAudibleAudio, idleCallReducer } from "./idle-call";
import type { AudioEnergySample, MeetingMediaController } from "./media";

export function useIdleCallGuard(controller: MeetingMediaController, enabled: boolean) {
  const [state, dispatch] = useReducer(idleCallReducer, { phase: "active", lastActivityAt: 0 });
  const busy = useRef(false);
  useEffect(() => {
    dispatch({ type: "reset", now: Date.now() });
    if (!enabled) return;
    let stopped = false;
    let previous: AudioEnergySample[] = [];
    const sample = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const next = await controller.sampleAudioEnergy();
        if (stopped) return;
        dispatch({ type: "sample", audible: hasAudibleAudio(previous, next), now: Date.now() });
        previous = next;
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
  }, [controller, enabled]);
  const stay = useCallback(() => dispatch({ type: "stay", now: Date.now() }), []);
  return {
    prompt: enabled && state.phase === "prompt" ? { deadline: state.deadline } : null,
    expired: enabled && state.phase === "expired",
    stay,
  };
}
