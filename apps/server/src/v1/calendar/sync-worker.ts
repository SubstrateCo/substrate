import type { ProviderSyncResult } from "@substrate/contracts/calendar";
import type { ValidationError } from "@substrate/database";
import type {
  CalendarSyncFailure,
  CalendarSyncPersistenceError,
} from "@substrate/database/calendar";

import {
  CalendarAccessRequired,
  CalendarCursorExpired,
  type CalendarProviderError,
  type CalendarSyncPublicationError,
} from "./errors";
import { Effect, Result } from "effect";

export interface SyncFailure {
  outcome: CalendarSyncFailure;
  errorCode: string;
}

export function syncFailure(error: CalendarProviderError): SyncFailure {
  if (error instanceof CalendarCursorExpired)
    return { outcome: "reset", errorCode: error.errorCode };
  if (error instanceof CalendarAccessRequired)
    return { outcome: "reauth_required", errorCode: error.errorCode };
  return { outcome: "retry", errorCode: error.errorCode };
}

type PersistenceFailure = CalendarSyncPersistenceError | ValidationError;
type WriteFailure = PersistenceFailure | CalendarSyncPublicationError;

export interface CalendarSyncDependencies<Claim, Meeting> {
  claim(): Effect.Effect<Claim | null, WriteFailure>;
  fetch(claim: Claim): Effect.Effect<ProviderSyncResult, CalendarProviderError>;
  commit(claim: Claim, result: ProviderSyncResult): Effect.Effect<void, WriteFailure>;
  fail(claim: Claim, failure: SyncFailure): Effect.Effect<void, WriteFailure>;
  claimEndedMeetings(): Effect.Effect<Meeting[], PersistenceFailure>;
  recordMeeting(meeting: Meeting): Effect.Effect<void, WriteFailure>;
  reportFailure(message: string): void;
}

const calendarSyncBatch = 10;

export function createCalendarSyncWorker<Claim, Meeting>(
  dependencies: CalendarSyncDependencies<Claim, Meeting>,
): Effect.Effect<void> {
  const reportFailure = (message: string) => Effect.sync(() => dependencies.reportFailure(message));

  const syncCalendars = Effect.gen(function* () {
    for (let i = 0; i < calendarSyncBatch; i++) {
      const claim = yield* dependencies.claim();
      if (!claim) return;
      const result = yield* Effect.result(
        dependencies.fetch(claim).pipe(Effect.mapError(syncFailure)),
      );
      if (Result.isFailure(result)) {
        yield* reportFailure(`Calendar sync failed: ${result.failure.errorCode}.`);
        yield* dependencies
          .fail(claim, result.failure)
          .pipe(
            Effect.catchTag("CalendarSyncPublicationError", () =>
              reportFailure(
                "Calendar sync failure was saved but changes could not be published; delivery will be retried.",
              ),
            ),
          );
        continue;
      }
      yield* dependencies.commit(claim, result.success).pipe(
        Effect.catchTag("CalendarSyncPublicationError", () =>
          reportFailure(
            "Calendar sync was saved but changes could not be published; delivery will be retried.",
          ),
        ),
        Effect.catch(() => reportFailure("Calendar sync could not be saved; it will be retried.")),
      );
    }
  });

  const recordMeetings = Effect.gen(function* () {
    const meetings = yield* dependencies.claimEndedMeetings();
    yield* Effect.forEach(
      meetings,
      (meeting) =>
        dependencies.recordMeeting(meeting).pipe(
          Effect.catchTag("CalendarSyncPublicationError", () =>
            reportFailure(
              "Meeting interactions were saved but changes could not be published; delivery will be retried.",
            ),
          ),
          Effect.catch(() => reportFailure("A meeting interaction failed; it will be retried.")),
        ),
      { concurrency: 1, discard: true },
    );
  });

  return Effect.gen(function* () {
    yield* syncCalendars.pipe(
      Effect.catch(() => reportFailure("Calendar sync is unavailable; it will be retried.")),
    );
    yield* recordMeetings.pipe(
      Effect.catch(() =>
        reportFailure("Meeting interactions are unavailable; they will be retried."),
      ),
    );
  });
}
