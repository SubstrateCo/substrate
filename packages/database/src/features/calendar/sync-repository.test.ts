import type { ProviderSyncResult } from "@substrate/contracts/calendar";

import type { DatabaseExecutor } from "../../core/executor";
import { ValidationError } from "../../errors";
import { calendarEvents, calendars, entities, realtimeOutbox } from "../../schema";
import { connectCalendar, leaseCalendar, providerEvent } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { CalendarSyncPersistenceError, createCalendarSyncRepository } from "./sync-repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

const f = setupDatabase();
const imported: ProviderSyncResult = {
  fullSync: true,
  events: [providerEvent({ providerEventId: "imported" })],
  cancelledEventIds: [],
  nextCursor: "next-cursor",
};

const outboxRows = () => f.db.select().from(realtimeOutbox).orderBy(realtimeOutbox.id);
const eventRows = () => f.db.select().from(calendarEvents);
const eventEntities = () =>
  f.db.select().from(entities).where(eq(entities.entityType, "calendar_event"));
async function calendarState(id: string) {
  const [row] = await f.db
    .select({
      cursor: calendars.syncCursor,
      generation: calendars.syncGeneration,
      status: calendars.syncStatus,
      lease: calendars.syncLeaseToken,
    })
    .from(calendars)
    .where(eq(calendars.entityId, id));
  return row!;
}

function beforeCommit(failure?: Error) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const db = new Proxy(f.db, {
    get(target, property: keyof DatabaseExecutor) {
      if (property !== "transaction") return target[property];
      return <T>(
        work: (tx: DatabaseExecutor) => Promise<T>,
        options?: Parameters<DatabaseExecutor["transaction"]>[1],
      ) =>
        target
          .transaction(async (tx) => {
            const result = await work(tx);
            entered.resolve();
            await release.promise;
            if (failure) throw failure;
            return result;
          }, options)
          .finally(() => finished.resolve());
    },
  });
  return { db, entered: entered.promise, release: release.resolve, finished: finished.promise };
}

test("the Effect boundary returns committed records, cursor and durable hints together", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const claim = await leaseCalendar(f.db, calendar.entityId);
  const committed = await Effect.runPromise(
    createCalendarSyncRepository(f.db).commit({
      claim,
      result: imported,
    }),
  );
  expect(committed.result.committed).toBe(true);
  expect(await calendarState(calendar.entityId)).toMatchObject({
    cursor: imported.nextCursor,
    generation: 1,
    lease: null,
  });
  expect(await eventRows()).toMatchObject([{ providerEventId: "imported" }]);
  const [batch] = await f.db
    .select()
    .from(realtimeOutbox)
    .where(eq(realtimeOutbox.id, committed.outbox!.id));
  expect(batch!.changes).toEqual(committed.outbox!.changes);
  expect(committed.hints).toContainEqual(expect.objectContaining({ entityId: calendar.entityId }));
});

test("a transaction failure is typed and rolls back records, cursor, and outbox together", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const claim = await leaseCalendar(f.db, calendar.entityId);
  const before = await calendarState(calendar.entityId);
  const outboxBefore = await outboxRows();
  const cause = new Error("Commit unavailable.");
  const gate = beforeCommit(cause);
  gate.release();
  const failure = await Effect.runPromise(
    Effect.flip(
      createCalendarSyncRepository(gate.db).commit({
        claim,
        result: imported,
      }),
    ),
  );
  expect(failure).toBeInstanceOf(CalendarSyncPersistenceError);
  expect(failure).toMatchObject({ _tag: "CalendarSyncPersistenceError", operation: "commit" });
  expect(failure.cause).toBe(cause);
  expect(await calendarState(calendar.entityId)).toEqual(before);
  expect(await eventRows()).toEqual([]);
  expect(await eventEntities()).toEqual([]);
  expect(await outboxRows()).toEqual(outboxBefore);
});

test.each([TypeError, ReferenceError])(
  "%s stays a defect instead of a persistence failure",
  async (ErrorConstructor) => {
    const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
    const claim = await leaseCalendar(f.db, calendar.entityId);
    const before = await calendarState(calendar.entityId);
    const outboxBefore = await outboxRows();
    const cause = new ErrorConstructor("Unexpected implementation error.");
    const gate = beforeCommit(cause);
    gate.release();
    const failure = await Effect.runPromise(
      Effect.result(
        createCalendarSyncRepository(gate.db).commit({
          claim,
          result: imported,
        }),
      ),
    ).catch((error) => error);
    expect(failure).toBe(cause);
    expect(await calendarState(calendar.entityId)).toEqual(before);
    expect(await eventRows()).toEqual([]);
    expect(await outboxRows()).toEqual(outboxBefore);
  },
);

test("invalid input stays a validation failure rather than a persistence failure", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const outboxBefore = await outboxRows();
  const failure = await Effect.runPromise(
    Effect.flip(createCalendarSyncRepository(f.db).claim({ leaseMs: 0 })),
  );
  expect(failure).toBeInstanceOf(ValidationError);
  expect((await calendarState(calendar.entityId)).lease).toBeNull();
  expect(await outboxRows()).toEqual(outboxBefore);
});

test("calendar leases and sync deadlines use the Effect clock at execution time", async () => {
  const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const now = Date.now() + 60_000;
  await f.db.update(calendars).set({ nextSyncAt: new Date(now) });
  const repository = createCalendarSyncRepository(f.db);
  const claim = repository.claim({ leaseMs: 60_000 });
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const leased = yield* claim;
      expect(leased.result?.calendarEntityId).toBe(calendar.entityId);
      yield* repository.commit({ claim: leased.result!, result: imported });
      expect((yield* repository.nextWorkAt())?.getTime()).toBe(now + 5 * 60_000);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test.each(["commit", "rollback"] as const)(
  "interruption waits for %s and never publishes an interrupted result",
  async (outcome) => {
    const { calendar } = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
    const claim = await leaseCalendar(f.db, calendar.entityId);
    const before = await calendarState(calendar.entityId);
    const outboxBefore = await outboxRows();
    const gate = beforeCommit(
      outcome === "rollback" ? new Error("Commit unavailable.") : undefined,
    );
    const controller = new AbortController();
    let settled = false;
    let published = false;
    const pending = Effect.runPromise(
      createCalendarSyncRepository(gate.db)
        .commit({ claim, result: imported })
        .pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              published = true;
            }),
          ),
        ),
      { signal: controller.signal },
    ).then(
      () => {
        settled = true;
        return true;
      },
      () => {
        settled = true;
        return false;
      },
    );
    try {
      await gate.entered;
      controller.abort();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(settled).toBe(false);
      expect(await calendarState(calendar.entityId)).toEqual(before);
      expect(await eventRows()).toEqual([]);
      expect(await outboxRows()).toEqual(outboxBefore);
    } finally {
      gate.release();
      await gate.finished;
    }
    expect(await pending).toBe(false);
    expect(published).toBe(false);
    if (outcome === "rollback") {
      expect(await calendarState(calendar.entityId)).toEqual(before);
      expect(await eventRows()).toEqual([]);
      expect(await eventEntities()).toEqual([]);
      expect(await outboxRows()).toEqual(outboxBefore);
    } else {
      expect(await calendarState(calendar.entityId)).toMatchObject({
        cursor: imported.nextCursor,
        lease: null,
      });
      expect(await eventRows()).toMatchObject([{ providerEventId: "imported" }]);
      const retained = (await outboxRows()).filter(
        (batch) => !outboxBefore.some((before) => before.id === batch.id),
      );
      expect(retained).toHaveLength(1);
      expect(retained[0]!.changes).toContainEqual(
        expect.objectContaining({ entityId: calendar.entityId }),
      );
    }
  },
);
