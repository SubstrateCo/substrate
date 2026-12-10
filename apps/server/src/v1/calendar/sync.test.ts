import type { Committed } from "@substrate/database";
import { calendarEvents, calendars, realtimeOutbox } from "@substrate/database/schema";

import { connectCalendar } from "../../../../../packages/database/src/testing/calendar";
import {
  enableCalendar,
  insertCalendar,
  insertMeeting,
} from "../../../../../packages/database/src/testing/calendar-completion";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import type { CalendarProviders } from "./providers";
import { createCalendarSync } from "./sync";
import { expect, spyOn, test } from "bun:test";
import { eq, isNull } from "drizzle-orm";
import { Clock, Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";

const f = setupDatabase();
const minute = 60_000;

function runTest(program: Effect.Effect<void, never, Scope.Scope>) {
  return Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())));
}

const setup = Effect.fnUntraced(function* ({
  failRecording = false,
  failPublishing = false,
  providers,
}: { failRecording?: boolean; failPublishing?: boolean; providers?: CalendarProviders } = {}) {
  const start = Date.now();
  yield* TestClock.setTime(start);
  const clock = yield* Clock.Clock;
  const runs: number[] = [];
  const { db } = recordQueries((query) => {
    // Each run ends by reading when calendar work is next due.
    if (query.startsWith("SELECT LEAST")) runs.push(clock.currentTimeMillisUnsafe() - start);
    if (
      failRecording &&
      query.startsWith('update "calendar_events" set "interactions_recorded_at"')
    )
      throw new Error("Recording failed.");
  });
  const scope = yield* Scope.fork(yield* Effect.scope);
  const calendarSync = yield* createCalendarSync({
    db,
    publish: async <T>(committed: Committed<T>) => {
      if (failPublishing && committed.outbox) throw new Error("Publication failed: token=secret");
      return committed.result;
    },
    providers: providers ?? {
      configured: ["google"],
      adapter: () =>
        Effect.succeed({
          listCalendars: () => Effect.succeed([]),
          syncEvents: () =>
            Effect.succeed({
              fullSync: true,
              events: [],
              cancelledEventIds: [],
              nextCursor: "cursor",
            }),
        }),
    },
  }).pipe(Effect.provideService(Scope.Scope, scope));
  return { runs, calendarSync, start, stop: Scope.close(scope, Exit.void) };
});

test("idle calendar sync runs at start and every 5 minutes, not every minute", () =>
  runTest(
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(5 * minute);
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(5 * minute);
      yield* s.calendarSync.idle;
      expect(s.runs).toEqual([0, 5 * minute, 10 * minute]);
      yield* s.stop;
      yield* TestClock.adjust(10 * minute);
      expect(s.runs).toHaveLength(3);
      yield* TestClock.testClockWith((clock) =>
        Effect.sync(() => {
          expect(clock.stateUnsafe().sleeps).toEqual([]);
        }),
      );
    }),
  ));

test("a requested sync runs at once, and the next sync time arms a timer before the backstop", () =>
  runTest(
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.calendarSync.idle;
      yield* Effect.promise(() =>
        connectCalendar(f.db, { userId: "alice", organizationId: f.orgA }),
      );
      yield* Effect.promise(() =>
        f.db.update(calendars).set({ nextSyncAt: new Date(s.start + 2 * minute) }),
      );
      yield* s.calendarSync.trigger;
      yield* s.calendarSync.idle;
      expect(s.runs).toEqual([0, 0]);
      yield* TestClock.adjust(2 * minute);
      yield* s.calendarSync.idle;
      expect(s.runs).toEqual([0, 0, 2 * minute]);
    }),
  ));

async function insertEndedMeetings(calendar: string, count: number) {
  for (let index = 0; index < count; index++)
    await insertMeeting(f, calendar, { endsAt: new Date(Date.now() - (index + 1) * minute) });
}

test("a full batch of ended meetings runs again at once until the backlog is done", async () => {
  await enableCalendar(f);
  await insertEndedMeetings(await insertCalendar(f), 60);
  await runTest(
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(1_000);
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(9_000);
      expect(s.runs).toEqual([0, 1_000]);
      const open = yield* Effect.promise(() =>
        f.db.select().from(calendarEvents).where(isNull(calendarEvents.interactionsRecordedAt)),
      );
      expect(open).toEqual([]);
    }),
  );
});

test("a full batch of meetings that cannot be recorded waits for the backstop", async () => {
  await enableCalendar(f);
  await insertEndedMeetings(await insertCalendar(f), 50);
  await runTest(
    Effect.gen(function* () {
      const s = yield* setup({ failRecording: true });
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(1_000);
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(5 * minute);
      yield* s.calendarSync.idle;
      yield* TestClock.adjust(5 * minute - 1_000);
      // One more run shows the batch did not change; then only the backstop runs.
      expect(s.runs).toEqual([0, 1_000, 1_000 + 5 * minute]);
    }),
  );
});

function pendingProvider() {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const providers: CalendarProviders = {
    configured: ["google"],
    adapter: () =>
      Effect.succeed({
        listCalendars: () => Effect.succeed([]),
        syncEvents: () =>
          Effect.promise(async () => {
            entered.resolve();
            await release.promise;
            return {
              fullSync: true,
              events: [],
              cancelledEventIds: [],
              nextCursor: "saved-cursor",
            };
          }),
      }),
  };
  return { providers, entered: entered.promise, release: release.resolve };
}

test("wakes during a provider request coalesce into one follow-up run", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const provider = pendingProvider();
  await runTest(
    Effect.gen(function* () {
      const s = yield* setup({ providers: provider.providers });
      try {
        yield* Effect.promise(() => provider.entered);
        yield* s.calendarSync.trigger;
        yield* s.calendarSync.trigger;
        provider.release();
        yield* s.calendarSync.idle;
        expect(s.runs).toEqual([0, 0]);
      } finally {
        provider.release();
      }
    }),
  );
});

test("shutdown drains the active sync, cancels pending wakes, and starts no more work", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const provider = pendingProvider();
  await runTest(
    Effect.gen(function* () {
      const s = yield* setup({ providers: provider.providers });
      yield* Effect.promise(() => provider.entered);
      yield* s.calendarSync.trigger;
      let stopped = false;
      const stopping = yield* s.stop.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            stopped = true;
          }),
        ),
        Effect.forkChild,
      );
      try {
        yield* Effect.yieldNow;
        expect(stopped).toBe(false);
      } finally {
        provider.release();
      }
      yield* Fiber.join(stopping);
      const [saved] = yield* Effect.promise(() =>
        f.db
          .select({ cursor: calendars.syncCursor })
          .from(calendars)
          .where(eq(calendars.entityId, calendar.entityId)),
      );
      expect(saved.cursor).toBe("saved-cursor");
      yield* TestClock.testClockWith((clock) =>
        Effect.sync(() => {
          expect(clock.stateUnsafe().sleeps).toEqual([]);
        }),
      );
      yield* s.calendarSync.trigger;
      yield* TestClock.adjust(10 * minute);
      expect(s.runs).toEqual([0]);
    }),
  );
});

test("a publication outage keeps the saved cursor and durable hints without marking sync as failed", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const before = await f.db.select({ id: realtimeOutbox.id }).from(realtimeOutbox);
  const warnings: string[] = [];
  const warn = spyOn(console, "warn").mockImplementation((message) => {
    warnings.push(String(message));
  });
  try {
    await runTest(
      Effect.gen(function* () {
        const s = yield* setup({ failPublishing: true });
        yield* s.calendarSync.idle;
        const [saved] = yield* Effect.promise(() =>
          f.db
            .select({
              cursor: calendars.syncCursor,
              status: calendars.syncStatus,
              error: calendars.syncErrorCode,
              generation: calendars.syncGeneration,
              lease: calendars.syncLeaseToken,
            })
            .from(calendars)
            .where(eq(calendars.entityId, calendar.entityId)),
        );
        expect(saved).toEqual({
          cursor: "cursor",
          status: "active",
          error: null,
          generation: 1,
          lease: null,
        });
        const stored = yield* Effect.promise(() => f.db.select().from(realtimeOutbox));
        const retained = stored.filter((batch) => !before.some((row) => row.id === batch.id));
        expect(retained).toHaveLength(1);
        expect(retained[0]!.changes).toContainEqual(
          expect.objectContaining({ entityId: calendar.entityId }),
        );
        expect(warnings).toEqual([
          "Calendar sync was saved but changes could not be published; delivery will be retried.",
        ]);
      }),
    );
  } finally {
    warn.mockRestore();
  }
});
