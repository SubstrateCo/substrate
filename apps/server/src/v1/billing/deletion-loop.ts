import { createWakeLoop, systemTimers, type Timers } from "../../shared/wake-loop";
import type { OrganizationDeletion } from "./deletion";

/**
 * Finds locks that a write started (a subscription that ended) and steps of other instances. A
 * "locked" mail waits an hour after the lock starts, so it goes out at most an hour late.
 */
const backstopMs = 60 * 60_000;
/** Organizations stepped per run: each step may be a whole purge. */
const batchSize = 5;

/**
 * Runs the deletion schedule. Time creates its work, not a write: each run returns when the next
 * step is due (a "locked" mail, a final warning, a purge, or a retry), and the loop wakes then, or
 * at the latest after an hour. A run that finds nothing due is one read-only statement. One
 * organization at a time; a failure waits for its retry and does not hold up the others. With
 * `enabled` false (the kill switch), it never runs: no mail, no purge.
 */
export function createOrganizationDeletionLoop(deps: {
  deletion: OrganizationDeletion;
  enabled: boolean;
  timers?: Timers;
}) {
  const { deletion, timers = systemTimers } = deps;
  const loop = createWakeLoop(
    async () => {
      await deletion.retryDeletedMails(timers.now());
      const { organizationIds, next } = await deletion.due(timers.now(), backstopMs);
      for (const organizationId of organizationIds.slice(0, batchSize)) {
        try {
          await deletion.process(organizationId);
        } catch (error) {
          console.error(
            `Organization deletion failed: ${organizationId}`,
            error instanceof Error ? error.name : "Unknown error",
          );
        }
      }
      if (organizationIds.length > batchSize) return timers.now();
      return Math.min(next ?? Infinity, deletion.nextRetry() ?? Infinity);
    },
    {
      backstopMs,
      timers,
      reportFailure: () => console.error("Organization deletion failed"),
    },
  );
  return {
    start: deps.enabled ? () => loop.start() : () => async () => {},
    idle: () => loop.idle(),
  };
}
