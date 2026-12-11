import { mailRetryDelayMs } from "@substrate/database/messaging";

import { MailDeliveryError } from "../../../mail/errors";
import { SharingMailPersistenceError } from "./mail-errors";
import { createSharingMailWorker, sharingMailBatch } from "./mail-worker";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

const invitation = {
  id: "invitation",
  email: "test@example.test",
  attempt: 1,
  name: "Shared",
  organizationName: "Partner",
};

test("failed sends settle an unsuccessful attempt and return its retry time without resending", async () => {
  let available = true;
  let sends = 0;
  const finished: boolean[] = [];
  const failures: string[] = [];
  const worker = createSharingMailWorker({
    claim: () =>
      Effect.sync(() => {
        if (!available) return null;
        available = false;
        return invitation;
      }),
    send: () =>
      Effect.suspend(() => {
        sends++;
        return Effect.fail(new MailDeliveryError({ cause: new Error("SMTP unavailable") }));
      }),
    finish: (_, sent) =>
      Effect.sync(() => {
        finished.push(sent);
      }),
    reportFailure: (message) => {
      failures.push(message);
    },
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* worker).toEqual({ retryAt: mailRetryDelayMs(1), backlog: false });
      expect(finished).toEqual([false]);
      expect(sends).toBe(1);
      expect(failures).toHaveLength(1);
      available = true;
      yield* worker;
      expect(finished).toEqual([false, false]);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("a failed claim is reported and does not block the next flush", async () => {
  let fail = true;
  let failures = 0;
  let claimed = 0;
  const worker = createSharingMailWorker({
    claim: () =>
      Effect.suspend(() => {
        claimed++;
        return fail
          ? Effect.fail(
              new SharingMailPersistenceError({ cause: new Error("Database unavailable") }),
            )
          : Effect.succeed(null);
      }),
    send: () => Effect.void,
    finish: () => Effect.void,
    reportFailure: () => {
      failures++;
    },
  });
  await Effect.runPromise(worker);
  expect(failures).toBe(1);
  fail = false;
  await Effect.runPromise(worker);
  expect(claimed).toBe(2);
  expect(failures).toBe(1);
});

test("the batch cap limits sends and reports backlog; successful sends settle as sent", async () => {
  let sent = 0;
  const finished: boolean[] = [];
  const result = await Effect.runPromise(
    createSharingMailWorker({
      claim: () => Effect.succeed(invitation),
      send: () =>
        Effect.sync(() => {
          sent++;
        }),
      finish: (_, success) =>
        Effect.sync(() => {
          finished.push(success);
        }),
      reportFailure: () => {},
    }),
  );
  expect(sent).toBe(sharingMailBatch);
  expect(finished).toEqual(Array.from({ length: sharingMailBatch }, () => true));
  expect(result).toEqual({ retryAt: undefined, backlog: true });
});

test("a failed settlement stops the batch instead of sending the next invitation", async () => {
  let sent = 0;
  let failures = 0;
  const result = await Effect.runPromise(
    createSharingMailWorker({
      claim: () => Effect.succeed(invitation),
      send: () =>
        Effect.sync(() => {
          sent++;
        }),
      finish: () =>
        Effect.fail(new SharingMailPersistenceError({ cause: new Error("Database unavailable") })),
      reportFailure: () => {
        failures++;
      },
    }),
  );
  expect(sent).toBe(1);
  expect(failures).toBe(1);
  expect(result.backlog).toBe(false);
});
