import type { ProviderSyncResult } from "@substrate/contracts/calendar";

import {
  CalendarAccessRequired,
  CalendarCursorExpired,
  CalendarProviderFailure,
  ProviderNotConfigured,
  ProviderNotImplemented,
} from "./errors";
import {
  createCalendarSyncWorker,
  syncFailure,
  type CalendarSyncDependencies,
  type SyncFailure,
} from "./sync-worker";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const synced: ProviderSyncResult = {
  fullSync: true,
  events: [],
  cancelledEventIds: [],
  nextCursor: "cursor",
};

interface Log {
  committed: string[];
  failed: ({ claim: string } & SyncFailure)[];
  recorded: string[];
  failures: string[];
}

function fixture(
  overrides: Partial<CalendarSyncDependencies<string, string>> & { queue?: string[] } = {},
) {
  const queue = [...(overrides.queue ?? [])];
  const log: Log = { committed: [], failed: [], recorded: [], failures: [] };
  const worker = createCalendarSyncWorker<string, string>({
    claim: () => Effect.sync(() => queue.shift() ?? null),
    fetch: () => Effect.succeed(synced),
    commit: (claim) =>
      Effect.sync(() => {
        log.committed.push(claim);
      }),
    fail: (claim, failure) =>
      Effect.sync(() => {
        log.failed.push({ claim, ...failure });
      }),
    claimEndedMeetings: () => Effect.succeed([]),
    recordMeeting: (meeting) =>
      Effect.sync(() => {
        log.recorded.push(meeting);
      }),
    reportFailure: (message) => {
      log.failures.push(message);
    },
    ...overrides,
  });
  return { run: (signal?: AbortSignal) => Effect.runPromise(worker, { signal }), log, queue };
}

test("provider errors map to the calendar's failure outcome", () => {
  expect(syncFailure(new CalendarCursorExpired("provider_gone", "Expired."))).toEqual({
    outcome: "reset",
    errorCode: "provider_gone",
  });
  expect(syncFailure(new CalendarAccessRequired("reauth_required", "Revoked."))).toEqual({
    outcome: "reauth_required",
    errorCode: "reauth_required",
  });
  expect(syncFailure(new CalendarAccessRequired("calendar_scope_missing", "No scope."))).toEqual({
    outcome: "reauth_required",
    errorCode: "calendar_scope_missing",
  });
  for (const error of [
    new ProviderNotImplemented(),
    new ProviderNotConfigured(),
    new CalendarProviderFailure("provider_rate_limited", "Rate-limited."),
    new CalendarProviderFailure("provider_http_503", "Down"),
  ])
    expect(syncFailure(error)).toEqual({ outcome: "retry", errorCode: error.errorCode });
  expect(syncFailure(undefined)).toEqual({
    outcome: "retry",
    errorCode: "sync_failed",
  });
});

test("a failing calendar is recorded and the rest of the batch still syncs", async () => {
  const { run, log } = fixture({
    queue: ["expired", "revoked", "crashed", "healthy"],
    fetch: (claim) => {
      if (claim === "expired")
        return Effect.fail(new CalendarCursorExpired("provider_gone", "Expired."));
      if (claim === "revoked")
        return Effect.fail(new CalendarAccessRequired("reauth_required", "Revoked."));
      if (claim === "crashed") return Effect.die(new Error("token=secret"));
      return Effect.succeed(synced);
    },
  });
  await run();
  expect(log.failed).toEqual([
    { claim: "expired", outcome: "reset", errorCode: "provider_gone" },
    { claim: "revoked", outcome: "reauth_required", errorCode: "reauth_required" },
    { claim: "crashed", outcome: "retry", errorCode: "sync_failed" },
  ]);
  expect(log.failures.join(" ")).not.toContain("secret");
  expect(log.committed).toEqual(["healthy"]);
});

test("a failed commit does not record a provider failure or stop the batch", async () => {
  const { run, log } = fixture({
    queue: ["lost", "next"],
    commit: (claim) => {
      if (claim === "lost") return Effect.fail(new Error("Database unavailable"));
      return Effect.sync(() => {
        log.committed.push(claim);
      });
    },
  });
  await run();
  expect(log.failed).toEqual([]);
  expect(log.committed).toEqual(["next"]);
  expect(log.failures).toHaveLength(1);
});

test("ended meetings are recorded after syncing, and one failure does not stop the others", async () => {
  const order: string[] = [];
  const { run, log } = fixture({
    queue: ["calendar"],
    commit: () =>
      Effect.sync(() => {
        order.push("commit");
      }),
    claimEndedMeetings: () =>
      Effect.sync(() => {
        order.push("meetings");
        return ["broken", "ended"];
      }),
    recordMeeting: (meeting) => {
      if (meeting === "broken") return Effect.fail(new Error("Constraint failed"));
      return Effect.sync(() => {
        log.recorded.push(meeting);
      });
    },
  });
  await run();
  expect(order).toEqual(["commit", "meetings"]);
  expect(log.recorded).toEqual(["ended"]);
  expect(log.failures).toHaveLength(1);
});

test("a failed claim still runs the meeting step and does not block later runs", async () => {
  let fail = true;
  const { run, log } = fixture({
    claim: () => (fail ? Effect.fail(new Error("Database unavailable")) : Effect.succeed(null)),
    claimEndedMeetings: () => Effect.succeed(["ended"]),
  });
  await run();
  expect(log.recorded).toEqual(["ended"]);
  fail = false;
  await run();
  expect(log.recorded).toEqual(["ended", "ended"]);
  expect(log.failures).toHaveLength(1);
});

test("one run syncs at most 10 calendars and leaves the rest for another run", async () => {
  const calendars = Array.from({ length: 12 }, (_, index) => `calendar-${index}`);
  const { run, log, queue } = fixture({ queue: calendars });
  await run();
  expect(log.committed).toEqual(calendars.slice(0, 10));
  expect(queue).toEqual(calendars.slice(10));
  await run();
  expect(log.committed).toEqual(calendars);
  expect(queue).toEqual([]);
});

test("a failure to save a provider failure ends the sync batch but still records meetings", async () => {
  const { run, log, queue } = fixture({
    queue: ["broken", "next"],
    fetch: () => Effect.fail(new CalendarAccessRequired("reauth_required", "Revoked.")),
    fail: () => Effect.fail(new Error("Database unavailable")),
    claimEndedMeetings: () => Effect.succeed(["ended"]),
  });
  await run();
  expect(queue).toEqual(["next"]);
  expect(log.committed).toEqual([]);
  expect(log.recorded).toEqual(["ended"]);
  expect(log.failures).toEqual([
    "Calendar sync failed: reauth_required.",
    "Calendar sync is unavailable; it will be retried.",
  ]);
});

test("interrupting a provider read neither commits nor records a provider failure", async () => {
  const entered = Promise.withResolvers<void>();
  const controller = new AbortController();
  const { run, log, queue } = fixture({
    queue: ["pending", "next"],
    fetch: () => Effect.sync(() => entered.resolve()).pipe(Effect.andThen(Effect.never)),
    claimEndedMeetings: () => Effect.succeed(["ended"]),
  });
  const pending = run(controller.signal);
  await entered.promise;
  controller.abort();
  const completed = await pending.then(
    () => true,
    () => false,
  );
  expect(completed).toBe(false);
  expect(log.committed).toEqual([]);
  expect(log.failed).toEqual([]);
  expect(log.recorded).toEqual([]);
  expect(queue).toEqual(["next"]);
});
