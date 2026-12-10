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
import { createWakeLoop, systemTimers, type Timers } from "../../shared/wake-loop";
import type { CalendarProviders } from "./providers";
import { createCalendarSyncWorker } from "./sync-worker";
import { Effect } from "effect";

const leaseMs = 5 * 60_000;
/** Finds work that a lost wake or a gate change (an app or consent turned on) made due. */
const calendarBackstopMs = 5 * 60_000;
const endedMeetingBatch = 50;

export function createCalendarSync(deps: {
  db: Database;
  publish: CommittedPublisher;
  providers: CalendarProviders;
  timers?: Timers;
}) {
  const { db, publish, providers, timers = systemTimers } = deps;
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
      return yield* adapter.syncEvents(
        { userId: claim.ownerUserId, accountId: claim.credentialAccountId },
        {
          providerCalendarId: claim.providerCalendarId,
          syncCursor: claim.syncCursor,
          syncWindowStart: claim.syncWindowStart,
          now: new Date(),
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
  const loop = createWakeLoop(
    async () => {
      await Effect.runPromise(worker);
      const next = (await nextCalendarWorkAt(db, new Date(timers.now())))?.getTime();
      return takeBacklog() ? timers.now() : next;
    },
    { backstopMs: calendarBackstopMs, timers },
  );
  return { start: () => loop.start(), trigger: () => loop.wake(), idle: () => loop.idle() };
}
