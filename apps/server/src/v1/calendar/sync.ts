import {
  claimCalendarSync,
  claimEndedMeetings,
  commitCalendarSync,
  failCalendarSync,
  nextCalendarWorkAt,
  recordMeetingInteractions,
  type CalendarSyncClaim,
} from "@substrate/database/calendar";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { CalendarProviders } from "./providers";
import { startCalendarSyncLoop } from "./sync-loop";
import { createCalendarSyncWorker } from "./sync-worker";
import { Clock, Effect } from "effect";

const leaseMs = 5 * 60_000;
const endedMeetingBatch = 50;

export const createCalendarSync = Effect.fn("createCalendarSync")(function* (deps: {
  db: Database;
  publish: CommittedPublisher;
  providers: CalendarProviders;
}) {
  const { db, publish, providers } = deps;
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
    Awaited<ReturnType<typeof claimEndedMeetings>>[number]
  >({
    claim: async () => publish(await claimCalendarSync(db, { leaseMs })),
    fetch: Effect.fn("CalendarSync.fetch")(function* (claim: CalendarSyncClaim) {
      const adapter = yield* providers.adapter(claim.provider);
      const now = yield* Clock.currentTimeMillis;
      return yield* adapter.syncEvents(
        { userId: claim.ownerUserId, accountId: claim.credentialAccountId },
        {
          providerCalendarId: claim.providerCalendarId,
          syncCursor: claim.syncCursor,
          syncWindowStart: claim.syncWindowStart,
          now: new Date(now),
        },
      );
    }),
    commit: async (claim, result) => {
      await publish(await commitCalendarSync(db, { claim, result }));
    },
    fail: async (claim, { outcome, errorCode }) => {
      await publish(await failCalendarSync(db, { claim, outcome, errorCode }));
    },
    claimEndedMeetings: async () => {
      const meetings = await claimEndedMeetings(db, { limit: endedMeetingBatch });
      const batch = meetings.map((meeting) => meeting.eventEntityId).join();
      backlog = meetings.length >= endedMeetingBatch && batch !== endedBatch;
      endedBatch = batch;
      return meetings;
    },
    recordMeeting: async (meeting) => {
      await publish(await recordMeetingInteractions(db, meeting));
    },
    reportFailure: (message) => console.warn(message),
  });

  // Runs when a sync is requested, when ended meetings are left over, and otherwise when the next
  // sync or meeting end is due.
  return yield* startCalendarSyncLoop(
    Effect.gen(function* () {
      yield* worker;
      const now = yield* Clock.currentTimeMillis;
      const next = yield* Effect.tryPromise(() => nextCalendarWorkAt(db, new Date(now)));
      return takeBacklog() ? now : next?.getTime();
    }),
  );
});
