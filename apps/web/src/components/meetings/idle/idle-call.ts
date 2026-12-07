import type { MeetingMediaController } from "@substrate/contracts/meetings/media/controller";
import {
  idleCallReducer,
  idlePromptDeadline,
  sampleAudio,
  type IdleCallEvent,
  type IdleCallState,
} from "@substrate/contracts/meetings/media/idle";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

export function useIdleCallGuard(
  controller: MeetingMediaController,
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
