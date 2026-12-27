import { turnTranscriptRetentionMs } from "@substrate/contracts/agent-work/desktop";

import type { HostStore } from "../ports.ts";
import { runtimeCall } from "./work.ts";
import { Clock, Effect, Result } from "effect";

const day = 24 * 60 * 60_000;
/** Owner decision D7: local turn logs go 90 days after the turn finished. */
export const transcriptRetentionMs = turnTranscriptRetentionMs;
/** The prune runs at most once a day. */
const minimumIntervalMs = day;
/** Below the platform timer limit (about 24.8 days); a later check just runs again. */
const maximumTimerMs = 20 * day;

/**
 * Deletes the account's local transcripts and turn attempts 90 days after their turn finished:
 * once when the host starts, then with one timer at the time the next turn end crosses the
 * cutoff, at most once a day. Live turns are kept.
 */
export const createTranscriptRetention = Effect.fn("agentHost.transcriptRetention")(
  function* (options: {
    store: { events: Pick<HostStore["events"], "pruneFinished"> };
    /** Turns that run here now. */
    liveTurnIds: () => { organizationId: string; turnId: string }[];
    log: (message: string) => void;
  }) {
    const now = yield* Clock.currentTimeMillis;
    // SQLite cannot cancel an accepted prune. Drain it before the account store closes.
    const result = yield* Effect.result(
      runtimeCall(() =>
        options.store.events.pruneFinished(now - transcriptRetentionMs, options.liveTurnIds()),
      ).pipe(Effect.uninterruptible),
    );
    if (Result.isFailure(result)) {
      options.log("Could not remove old agent turn logs.");
      // Try again in a day.
      yield* Effect.sleep(minimumIntervalMs);
      return;
    }
    const dueAt = (result.success.nextFinishedAt ?? now) + transcriptRetentionMs;
    const delay = dueAt - (yield* Clock.currentTimeMillis);
    yield* Effect.sleep(Math.min(Math.max(delay, minimumIntervalMs), maximumTimerMs));
  },
  (task) => Effect.forever(task),
);
