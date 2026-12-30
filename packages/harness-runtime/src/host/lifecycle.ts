import { nativeSessionMachine, transitionSession } from "./session-machine.ts";
import type { CloseReason, HostClock, LiveSession } from "./types.ts";
import { Effect } from "effect";

/** Preserve the first reason when an interrupt overlaps a configuration change. */
export function drainSession(live: LiveSession, reason: CloseReason) {
  live.reason ??= reason;
  if (nativeSessionMachine.canFire(live.state, "drain")) transitionSession(live, "drain");
  return live.reason;
}

/** Keeps lifecycle deadlines on the host's unref'd clock, including its test clock. */
export function hostDelay(clock: HostClock, milliseconds: number): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const cancel = clock.later(() => resume(Effect.void), milliseconds);
    return Effect.sync(cancel);
  });
}
