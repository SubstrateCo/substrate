import type { Committed } from "@substrate/database";
import { calendars, realtimeOutbox } from "@substrate/database/schema";

import { connectCalendar } from "../../../../../packages/database/src/testing/calendar";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import type { CalendarProviders } from "./providers";
import { createCalendarSync } from "./sync";
import { expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Clock, Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";

const f = setupDatabase();
const minute = 60_000;

function runTest(program: Effect.Effect<void, never, Scope.Scope>) {
  return Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())));
}

const setup = Effect.fnUntraced(function* ({
  failPublishing = false,
  failClaim = false,
  providers,
}: { failPublishing?: boolean; failClaim?: boolean; providers?: CalendarProviders } = {}) {
  const start = Date.now();
  yield* TestClock.setTime(start);
  const clock = yield* Clock.Clock;
  const runs: number[] = [];
  const { db } = recordQueries((query) => {
    if (query.includes("min(GREATEST(")) runs.push(clock.currentTimeMillisUnsafe() - start);
  });
  const scope = yield* Scope.fork(yield* Effect.scope);
  const calendarSync = yield* createCalendarSync({
    db,
    publish: async <T>(committed: Committed<T>) => {
      if (failClaim && !committed.outbox && committed.hints.length) throw new Error("Offline");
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

function pendingProvider() {
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  const providers: CalendarProviders = {
    configured: ["google"],
    adapter: () =>
      Effect.succeed({
        listCalendars: () => Effect.succeed([]),
        syncEvents: () =>
          Effect.promise(async (signal) => {
            entered.resolve(signal);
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

test("a failed claim hint still lets the worker save the cursor", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  await runTest(
    Effect.gen(function* () {
      const s = yield* setup({ failClaim: true });
      yield* s.calendarSync.idle;
    }),
  );
  const [row] = await f.db.select().from(calendars);
  expect(row).toMatchObject({ syncCursor: "cursor", syncLeaseToken: null });
});

test("a stalled fetch releases the lease for delayed retry before expiry", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  await f.db.update(calendars).set({ syncCursor: "previous" });
  const provider = pendingProvider();
  await runTest(
    Effect.gen(function* () {
      const s = yield* setup({ providers: provider.providers });
      const signal = yield* Effect.promise(() => provider.entered);
      yield* TestClock.adjust(5 * minute - 1);
      provider.release();
      expect(signal.aborted).toBe(true);
      yield* s.calendarSync.idle;
      const [row] = yield* Effect.promise(() => f.db.select().from(calendars));
      expect(row).toMatchObject({
        syncStatus: "error",
        syncErrorCode: "provider_timeout",
        syncCursor: "previous",
        syncLeaseToken: null,
      });
      expect(row!.nextSyncAt!.getTime()).toBeGreaterThan(s.start + 5 * minute);
    }),
  );
});

test("a lost lease reports the discarded result and preserves the replacement", async () => {
  await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const provider = pendingProvider();
  const token = crypto.randomUUID();
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    await runTest(
      Effect.gen(function* () {
        const s = yield* setup({ providers: provider.providers });
        yield* Effect.promise(() => provider.entered);
        yield* Effect.promise(() => f.db.update(calendars).set({ syncLeaseToken: token }));
        provider.release();
        yield* s.calendarSync.idle;
      }),
    );
    const [row] = await f.db.select().from(calendars);
    expect(row).toMatchObject({ syncCursor: null, syncLeaseToken: token });
    expect(warn).toHaveBeenCalledWith("Calendar sync discarded: lease or eligibility lost.");
  } finally {
    warn.mockRestore();
  }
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
      expect(saved).toEqual({ cursor: "saved-cursor" });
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
