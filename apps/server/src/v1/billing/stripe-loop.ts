import type { RealtimeHint } from "@substrate/contracts/realtime";
import { stripeBillingWork, type Database } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import { createWakeLoop } from "../../shared/wake-loop";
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
  const retries = new Map<string, { at: number; delayMs: number }>();

  const loop = yield* createWakeLoop(
    Effect.tryPromise({
      try: async () => {
        const now = clock.currentTimeMillisUnsafe();
        const waiting = [...retries].flatMap(([id, retry]) => (retry.at > now ? [id] : []));
        const rows = await stripeBillingWork(db, new Date(now), {
          limit: batchSize,
          skip: waiting,
        });
        const found = new Set(rows.map((row) => row.organizationId));
        // A due retry whose organization needs nothing now is done.
        for (const [id, retry] of retries)
          if (retry.at <= now && !found.has(id)) retries.delete(id);
        for (const row of rows) {
          try {
            // A row that may look due until Stripe acts is read again after a backstop, not on
            // every wake.
            if (await work.provision(row))
              retries.set(row.organizationId, {
                at: clock.currentTimeMillisUnsafe() + backstopMs,
                delayMs: firstRetryMs / 2,
              });
            else retries.delete(row.organizationId);
          } catch (error) {
            const delayMs = Math.min(
              (retries.get(row.organizationId)?.delayMs ?? firstRetryMs / 2) * 2,
              backstopMs,
            );
            retries.set(row.organizationId, {
              at: clock.currentTimeMillisUnsafe() + delayMs,
              delayMs,
            });
            console.error(
              "Stripe billing sync failed",
              error instanceof Error ? error.name : "Unknown error",
            );
          }
        }
        if (rows.length === batchSize) return clock.currentTimeMillisUnsafe();
        const next = Math.min(...[...retries.values()].map((retry) => retry.at));
        return Number.isFinite(next) ? next : undefined;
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
    changed(hints: Pick<RealtimeHint, "domain" | "audience">[]) {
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
