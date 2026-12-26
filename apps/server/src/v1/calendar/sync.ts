import type { Committed } from "@substrate/database";
import { createCalendarSyncRepository, type CalendarSyncClaim } from "@substrate/database/calendar";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { CalendarSyncPublicationError } from "./errors";
import type { CalendarProviders } from "./providers";
import { startCalendarSyncLoop } from "./sync-loop";
import { createCalendarSyncWorker } from "./sync-worker";
import { DateTime, Effect } from "effect";

const leaseMs = 5 * 60_000;

export const createCalendarSync = Effect.fn("createCalendarSync")(function* (deps: {
  db: Database;
  publish: CommittedPublisher;
  providers: CalendarProviders;
}) {
  const { db, publish, providers } = deps;
  const repository = createCalendarSyncRepository(db);
  const publishCommitted = <T>(committed: Committed<T>) =>
    Effect.tryPromise({
      try: () => publish(committed),
      catch: (cause) => new CalendarSyncPublicationError({ cause }),
    });
  const worker = createCalendarSyncWorker<CalendarSyncClaim>({
    claim: () => repository.claim({ leaseMs }).pipe(Effect.flatMap(publishCommitted)),
    fetch: Effect.fn("CalendarSync.fetch")(function* (claim: CalendarSyncClaim) {
      const adapter = yield* providers.adapter(claim.provider);
      const now = yield* DateTime.nowAsDate;
      return yield* adapter.syncEvents(
        { userId: claim.ownerUserId, accountId: claim.credentialAccountId },
        {
          providerCalendarId: claim.providerCalendarId,
          syncCursor: claim.syncCursor,
          syncWindowStart: claim.syncWindowStart,
          now,
        },
      );
    }),
    commit: (claim, result) =>
      repository.commit({ claim, result }).pipe(Effect.flatMap(publishCommitted), Effect.asVoid),
    fail: (claim, { outcome, errorCode }) =>
      repository
        .fail({ claim, outcome, errorCode })
        .pipe(Effect.flatMap(publishCommitted), Effect.asVoid),
    reportFailure: (message) => console.warn(message),
  });

  return yield* startCalendarSyncLoop(
    Effect.gen(function* () {
      yield* worker;
      const next = yield* repository.nextWorkAt();
      return next?.getTime();
    }),
  );
});
