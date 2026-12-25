import type { RealtimeHintTarget } from "@substrate/contracts/realtime";
import { stripeBillingWork, type Database } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
import { createRetryBackoffMap } from "./retry-backoff";
import type { StripeBillingWorkService } from "./stripe-billing";
import { Clock, Effect } from "effect";

/** Finds work that no wake announced: another instance's write, or a crash before the wake. */
const backstopMs = 15 * 60_000;
const firstRetryMs = 60_000;
const batchSize = 50;

/**
 * Keeps each organization's live Stripe subscription in line with its billing row: seat sync after
 * membership changes, cancellation when it becomes complimentary, retries after Stripe failures,
 * and a read of Stripe when a trial or period end passed an hour ago without its webhook. It runs
 * when a write wakes it (an `organization` or `access` hint to an organization, which billing
 * changes, membership changes and the operator script send), at the next retry, and at the latest
 * every 15 minutes. A failed organization waits 1, 2, 4… minutes (at most 15) and
 * does not hold up the others.
 */
export const createStripeBillingLoop = Effect.fn("createStripeBillingLoop")(function* (deps: {
  db: Database;
  work: Pick<StripeBillingWorkService, "provision">;
}) {
  const { db, work } = deps;
  const clock = yield* Clock.Clock;
  const retries = createRetryBackoffMap({ firstRetryMs, maxRetryMs: backstopMs });

  const loop = yield* createWakeLoop(
    Effect.tryPromise({
      try: async () => {
        const now = clock.currentTimeMillisUnsafe();
        const rows = await stripeBillingWork(db, new Date(now), {
          limit: batchSize,
          skip: retries.waiting(now),
        });
        retries.prune(now, new Set(rows.map((row) => row.organizationId)));
        for (const row of rows) {
          try {
            if (await work.provision(row))
              retries.defer(row.organizationId, clock.currentTimeMillisUnsafe() + backstopMs);
            else retries.clear(row.organizationId);
          } catch (error) {
            retries.scheduleFailure(row.organizationId, clock.currentTimeMillisUnsafe());
            console.error(
              "Stripe billing sync failed",
              error instanceof Error ? error.name : "Unknown error",
            );
          }
        }
        if (rows.length === batchSize) return clock.currentTimeMillisUnsafe();
        return retries.nextAt();
      },
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    {
      backstopMs,
      reportFailure: () => console.error("Stripe billing sync failed"),
    },
  );

  return {
    /** Runs when a hint may have changed an organization's members or billing row. */
    changed(hints: RealtimeHintTarget[]) {
      return hints.some(
        (hint) =>
          (hint.domain === "organization" || hint.domain === "access") &&
          hint.audience[0] === "organization",
      )
        ? loop.wake()
        : Effect.void;
    },
    idle: loop.idle,
  };
});
