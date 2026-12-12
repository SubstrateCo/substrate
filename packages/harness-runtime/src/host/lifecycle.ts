import type { HostClock } from "./types.ts";
import { Effect } from "effect";

/** Keeps lifecycle deadlines on the host's unref'd clock, including its test clock. */
export function hostDelay(clock: HostClock, milliseconds: number): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const cancel = clock.later(() => resume(Effect.void), milliseconds);
    return Effect.sync(cancel);
  });
}
