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

type WriteFailure = CalendarSyncPersistenceError | ValidationError | CalendarSyncPublicationError;

export interface CalendarSyncDependencies<Claim> {
  claim(): Effect.Effect<Claim | null, WriteFailure>;
  fetch(claim: Claim): Effect.Effect<ProviderSyncResult, CalendarProviderError>;
  commit(claim: Claim, result: ProviderSyncResult): Effect.Effect<void, WriteFailure>;
  fail(claim: Claim, failure: SyncFailure): Effect.Effect<void, WriteFailure>;
  reportFailure(message: string): void;
}

const calendarSyncBatch = 10;

export function createCalendarSyncWorker<Claim>(
  dependencies: CalendarSyncDependencies<Claim>,
): Effect.Effect<void> {
  const reportFailure = (message: string) => Effect.sync(() => dependencies.reportFailure(message));
  const save = (write: Effect.Effect<void, WriteFailure>, subject: string) =>
    Effect.catchTag(write, "CalendarSyncPublicationError", () =>
      reportFailure(
        `${subject} was saved but changes could not be published; delivery will be retried.`,
      ),
    );

  const syncCalendars = Effect.gen(function* () {
    for (let i = 0; i < calendarSyncBatch; i++) {
      const claim = yield* dependencies.claim();
      if (!claim) return;
      const result = yield* Effect.result(dependencies.fetch(claim));
      if (Result.isFailure(result)) {
        const failure = syncFailure(result.failure);
        yield* reportFailure(`Calendar sync failed: ${failure.errorCode}.`);
        yield* save(dependencies.fail(claim, failure), "Calendar sync failure");
        continue;
      }
      yield* save(dependencies.commit(claim, result.success), "Calendar sync").pipe(
        Effect.catch(() => reportFailure("Calendar sync could not be saved; it will be retried.")),
      );
    }
  });

  return syncCalendars.pipe(
    Effect.catch(() => reportFailure("Calendar sync is unavailable; it will be retried.")),
  );
}
