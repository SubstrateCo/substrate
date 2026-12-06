import { turnTranscriptRetentionMs } from "@substrate/contracts/agent-work/desktop";

import type { HostStore, RuntimeTimers } from "../ports.ts";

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
export function createTranscriptRetention(options: {
  store: { events: Pick<HostStore["events"], "pruneFinished"> };
  later: RuntimeTimers["later"];
  now: () => number;
  /** Turns that run here now. */
  liveTurnIds: () => string[];
  log: (message: string) => void;
}) {
  let cancel: (() => void) | undefined;
  let stopped = false;

  function schedule(dueAt: number) {
    if (stopped) return;
    const delay = Math.min(Math.max(dueAt - options.now(), minimumIntervalMs), maximumTimerMs);
    cancel = options.later(() => void prune(), delay);
  }

  async function prune() {
    cancel = undefined;
    if (stopped) return;
    const now = options.now();
    let next: number | null = null;
    try {
      ({ nextFinishedAt: next } = await options.store.events.pruneFinished(
        now - transcriptRetentionMs,
        options.liveTurnIds(),
      ));
    } catch {
      options.log("Could not remove old agent turn logs.");
      // Try again in a day.
      schedule(now);
      return;
    }
    schedule((next ?? now) + transcriptRetentionMs);
  }

  return {
    start: () => prune(),
    stop() {
      stopped = true;
      cancel?.();
    },
  };
}
