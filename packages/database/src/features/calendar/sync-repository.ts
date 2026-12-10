import type { DatabaseExecutor } from "../../core/executor";
import { ValidationError } from "../../errors";
import { claimEndedMeetings, recordMeetingInteractions } from "./completion/completion";
import {
  claimCalendarSync,
  commitCalendarSync,
  failCalendarSync,
  nextCalendarWorkAt,
} from "./sync";
import { Clock, Effect, Schema } from "effect";

export class CalendarSyncPersistenceError extends Schema.TaggedError<CalendarSyncPersistenceError>()(
  "CalendarSyncPersistenceError",
  {
    operation: Schema.Literals([
      "claim",
      "commit",
      "fail",
      "claimEndedMeetings",
      "recordMeeting",
      "nextWorkAt",
    ]),
    cause: Schema.Defect(),
  },
) {}

export function createCalendarSyncRepository(db: DatabaseExecutor) {
  const execute = Effect.fnUntraced(function* <T>(
    operation: CalendarSyncPersistenceError["operation"],
    work: (now: Date) => Promise<T>,
  ) {
    const now = new Date(yield* Clock.currentTimeMillis);
    return yield* Effect.tryPromise({
      try: () => work(now),
      catch: (cause) =>
        cause instanceof ValidationError
          ? cause
          : new CalendarSyncPersistenceError({ operation, cause }),
    });
  });

  // PostgreSQL promises cannot be aborted here. Observe each write's settlement before interruption.
  return {
    claim: (input: { leaseMs: number }) =>
      execute("claim", (now) => claimCalendarSync(db, { ...input, now })).pipe(
        Effect.uninterruptible,
      ),
    commit: (input: Omit<Parameters<typeof commitCalendarSync>[1], "now">) =>
      execute("commit", (now) => commitCalendarSync(db, { ...input, now })).pipe(
        Effect.uninterruptible,
      ),
    fail: (input: Omit<Parameters<typeof failCalendarSync>[1], "now">) =>
      execute("fail", (now) => failCalendarSync(db, { ...input, now })).pipe(
        Effect.uninterruptible,
      ),
    claimEndedMeetings: (input: { limit: number }) =>
      execute("claimEndedMeetings", (now) => claimEndedMeetings(db, { ...input, now })),
    recordMeeting: (input: Omit<Parameters<typeof recordMeetingInteractions>[1], "now">) =>
      execute("recordMeeting", (now) => recordMeetingInteractions(db, { ...input, now })).pipe(
        Effect.uninterruptible,
      ),
    nextWorkAt: () => execute("nextWorkAt", (now) => nextCalendarWorkAt(db, now)),
  };
}
