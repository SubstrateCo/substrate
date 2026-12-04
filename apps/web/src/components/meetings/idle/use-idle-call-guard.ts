import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import {
  hasAudibleAudio,
  idleCallReducer,
  type IdleCallEvent,
  type IdleCallState,
} from "./idle-call";
import type { AudioEnergySample, MeetingMediaController } from "../media";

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
