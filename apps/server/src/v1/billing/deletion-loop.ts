import { BackgroundWorkError } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import type { OrganizationDeletion } from "./deletion";
import { Clock, Effect } from "effect";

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
export const createOrganizationDeletionLoop = Effect.fn("createOrganizationDeletionLoop")(
  function* (deps: { deletion: OrganizationDeletion; enabled: boolean }) {
    if (!deps.enabled) return { idle: Effect.void };
    const { deletion } = deps;
    const clock = yield* Clock.Clock;
    const loop = yield* createWakeLoop(
      Effect.tryPromise({
        try: async () => {
          await deletion.retryDeletedMails(clock.currentTimeMillisUnsafe());
          const { organizationIds, next } = await deletion.due(
            clock.currentTimeMillisUnsafe(),
            backstopMs,
          );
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
          if (organizationIds.length > batchSize) return clock.currentTimeMillisUnsafe();
          return Math.min(next ?? Infinity, deletion.nextRetry() ?? Infinity);
        },
        catch: (cause) => new BackgroundWorkError({ cause }),
      }),
      {
        backstopMs,
        reportFailure: () => console.error("Organization deletion failed"),
      },
    );
    return {
      idle: loop.idle,
    };
  },
);
