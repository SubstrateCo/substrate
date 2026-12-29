import type { Committed } from "@substrate/database";
import { createCalendarSyncRepository, type CalendarSyncClaim } from "@substrate/database/calendar";
import type { Database } from "@substrate/database/trusted";

import { tryBackgroundWork } from "../../shared/background-work-error";
import type { CommittedPublisher } from "../../shared/committed";
import { CalendarProviderFailure, CalendarSyncPublicationError } from "./errors";
import type { CalendarProviders } from "./providers";
import { startCalendarSyncLoop } from "./sync-loop";
import { createCalendarSyncWorker } from "./sync-worker";
import { Clock, DateTime, Effect } from "effect";

const leaseMs = 5 * 60_000;
const saveReserveMs = 15_000;
type TimedClaim = CalendarSyncClaim & { fetchDeadline: number };

export const createCalendarSync = Effect.fn("createCalendarSync")(function* (deps: {
  db: Database;
  publish: CommittedPublisher;
  providers: CalendarProviders;
}) {
  const { db, publish, providers } = deps;
  const repository = createCalendarSyncRepository(db);
  const publishWrite = (write: Committed<{ committed: boolean }>) =>
    write.result.committed
      ? Effect.tryPromise({
          try: () => publish(write),
          catch: (cause) => new CalendarSyncPublicationError({ cause }),
        }).pipe(Effect.asVoid)
      : Effect.sync(() => console.warn("Calendar sync discarded: lease or eligibility lost."));
  const worker = createCalendarSyncWorker<TimedClaim>({
    claim: Effect.fnUntraced(function* () {
      const fetchDeadline = (yield* Clock.currentTimeMillis) + leaseMs - saveReserveMs;
      const claimed = yield* repository.claim({ leaseMs });
      if (!claimed.result) return null;
      if (claimed.hints.length)
        yield* tryBackgroundWork(() => publish(claimed)).pipe(
          Effect.catch(() =>
            Effect.sync(() => console.warn("Calendar sync start was not published.")),
          ),
        );
      return { ...claimed.result, fetchDeadline };
    }),
    fetch: Effect.fn("CalendarSync.fetch")(function* (claim: TimedClaim) {
      const adapter = yield* providers.adapter(claim.provider);
      const now = yield* DateTime.nowAsDate;
      const duration = claim.fetchDeadline - now.getTime();
      const timeout = () =>
        Effect.fail(new CalendarProviderFailure("provider_timeout", "Calendar sync timed out."));
      if (duration <= 0) return yield* timeout();
      return yield* adapter
        .syncEvents(
          { userId: claim.ownerUserId, accountId: claim.credentialAccountId },
          {
            providerCalendarId: claim.providerCalendarId,
            syncCursor: claim.syncCursor,
            syncWindowStart: claim.syncWindowStart,
            now,
          },
        )
        .pipe(Effect.timeoutOrElse({ duration, orElse: timeout }));
    }),
    commit: (claim, result) =>
      repository.commit({ claim, result }).pipe(Effect.flatMap(publishWrite)),
    fail: (claim, failure) =>
      repository.fail({ claim, ...failure }).pipe(Effect.flatMap(publishWrite)),
    reportFailure: (message) => console.warn(message),
  });

  return yield* startCalendarSyncLoop(
    worker.pipe(
      Effect.andThen(() => repository.nextWorkAt()),
      Effect.map((next) => next?.getTime()),
    ),
  );
});
