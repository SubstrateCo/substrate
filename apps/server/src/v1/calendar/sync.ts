import type { Committed } from "@substrate/database";
import { createCalendarSyncRepository, type CalendarSyncClaim } from "@substrate/database/calendar";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { CalendarSyncPublicationError } from "./errors";
import type { CalendarProviders } from "./providers";
import { startCalendarSyncLoop } from "./sync-loop";
import { createCalendarSyncWorker } from "./sync-worker";
import { Clock, DateTime, Effect } from "effect";

const leaseMs = 5 * 60_000;
const endedMeetingBatch = 50;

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
  // A full batch of ended meetings may hide more. The same full batch again made no progress, so
  // it waits for the backstop instead of running again at once.
  let endedBatch = "";
  let backlog = false;
  const takeBacklog = () => {
    const left = backlog;
    backlog = false;
    return left;
  };
  const worker = createCalendarSyncWorker<
    CalendarSyncClaim,
    Effect.Success<ReturnType<typeof repository.claimEndedMeetings>>[number]
  >({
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
    claimEndedMeetings: Effect.fn("CalendarSync.claimEndedMeetings")(function* () {
      const meetings = yield* repository.claimEndedMeetings({ limit: endedMeetingBatch });
      const batch = meetings.map((meeting) => meeting.eventEntityId).join();
      backlog = meetings.length >= endedMeetingBatch && batch !== endedBatch;
      endedBatch = batch;
      return meetings;
    }),
    recordMeeting: (meeting) =>
      repository.recordMeeting(meeting).pipe(Effect.flatMap(publishCommitted), Effect.asVoid),
    reportFailure: (message) => console.warn(message),
  });

  // Runs when a sync is requested, when ended meetings are left over, and otherwise when the next
  // sync or meeting end is due.
  return yield* startCalendarSyncLoop(
    Effect.gen(function* () {
      yield* worker;
      const next = yield* repository.nextWorkAt();
      return takeBacklog() ? yield* Clock.currentTimeMillis : next?.getTime();
    }),
  );
});
