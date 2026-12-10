import type { ProviderSyncResult } from "@substrate/contracts/calendar";

import { CalendarAccessRequired, CalendarCursorExpired, CalendarProviderError } from "./errors";
import { Effect, Result } from "effect";
import type { z } from "zod";

export interface SyncFailure {
  outcome: "retry" | "reauth_required" | "reset";
  errorCode: string;
}

export function syncFailure(error: CalendarProviderError | undefined): SyncFailure {
  if (error instanceof CalendarCursorExpired)
    return { outcome: "reset", errorCode: error.errorCode };
  if (error instanceof CalendarAccessRequired)
    return { outcome: "reauth_required", errorCode: error.errorCode };
  return { outcome: "retry", errorCode: error?.errorCode ?? "sync_failed" };
}

export interface CalendarSyncDependencies<Claim, Meeting> {
  claim(): Promise<Claim | null>;
  fetch(claim: Claim): Effect.Effect<ProviderSyncResult, CalendarProviderError | z.ZodError>;
  commit(claim: Claim, result: ProviderSyncResult): Promise<void>;
  fail(claim: Claim, failure: SyncFailure): Promise<void>;
  claimEndedMeetings(): Promise<Meeting[]>;
  recordMeeting(meeting: Meeting): Promise<void>;
  reportFailure(message: string): void;
}

const calendarSyncBatch = 10;

export function createCalendarSyncWorker<Claim, Meeting>(
  dependencies: CalendarSyncDependencies<Claim, Meeting>,
): Effect.Effect<void> {
  const reportFailure = (message: string) => Effect.sync(() => dependencies.reportFailure(message));

  const syncCalendars = Effect.gen(function* () {
    for (let i = 0; i < calendarSyncBatch; i++) {
      const claim = yield* Effect.tryPromise(() => dependencies.claim());
      if (!claim) return;
      const result = yield* Effect.result(
        Effect.suspend(() => dependencies.fetch(claim)).pipe(
          Effect.mapError((error) =>
            syncFailure(error instanceof CalendarProviderError ? error : undefined),
          ),
          Effect.catchDefect(() => Effect.fail(syncFailure(undefined))),
        ),
      );
      if (Result.isFailure(result)) {
        yield* reportFailure(`Calendar sync failed: ${result.failure.errorCode}.`);
        yield* Effect.tryPromise(() => dependencies.fail(claim, result.failure));
        continue;
      }
      yield* Effect.tryPromise(() => dependencies.commit(claim, result.success)).pipe(
        Effect.catch(() => reportFailure("Calendar sync could not be saved; it will be retried.")),
      );
    }
  });

  const recordMeetings = Effect.gen(function* () {
    const meetings = yield* Effect.tryPromise(() => dependencies.claimEndedMeetings());
    yield* Effect.forEach(
      meetings,
      (meeting) =>
        Effect.tryPromise(() => dependencies.recordMeeting(meeting)).pipe(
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
