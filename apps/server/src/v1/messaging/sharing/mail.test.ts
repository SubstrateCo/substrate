import type { Committed } from "@substrate/database";
import { mailRetryDelayMs } from "@substrate/database/messaging";

import { connectionRepository } from "../../../../../../packages/database/src/core/connections/repository";
import { setupDatabase } from "../../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../../packages/database/src/testing/queries";
import { MailDeliveryError } from "../../../mail/errors";
import { createSharingMail } from "./mail";
import { expect, test } from "bun:test";
import { Clock, Effect } from "effect";
import { TestClock } from "effect/testing";

const f = setupDatabase();
const unexpectedMail = () => Effect.die(new Error("Sharing mail sends only sharing invitations."));

function setup(send: () => Effect.Effect<void, MailDeliveryError>) {
  return Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const claims: number[] = [];
    const { db } = recordQueries((query) => {
      if (query.includes("SKIP LOCKED")) claims.push(clock.currentTimeMillisUnsafe());
    });
    const sharingMail = yield* createSharingMail({
      db,
      mail: {
        resetPassword: unexpectedMail,
        passwordChanged: unexpectedMail,
        verifyEmail: unexpectedMail,
        organizationInvitation: unexpectedMail,
        sharingInvitation: send,
      },
      publish: async <T>(committed: Committed<T>) => committed.result,
    });
    return { claims, sharingMail };
  });
}

test("idle sharing mail claims at start and every 5 minutes, not every 30 s", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const s = yield* setup(() => Effect.void);
      yield* s.sharingMail.idle;
      yield* TestClock.adjust(5 * 60_000);
      yield* s.sharingMail.idle;
      yield* TestClock.adjust(5 * 60_000);
      yield* s.sharingMail.idle;
      expect(s.claims).toEqual([0, 300_000, 600_000]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("a new invitation wakes delivery and retries at its backoff, even after an unrelated wake", async () => {
  let attempts = 0;
  await Effect.runPromise(
    Effect.gen(function* () {
      const s = yield* setup(() =>
        Effect.suspend(() => {
          attempts++;
          return Effect.fail(new MailDeliveryError({ cause: new Error("SMTP unavailable") }));
        }),
      );
      yield* s.sharingMail.idle;
      yield* TestClock.adjust(1_000);
      yield* Effect.promise(async () => {
        await f.verifyEmails();
        await connectionRepository(f.db, { userId: "alice", organizationId: f.orgA }).invite(
          "partner@example.com",
        );
      });
      s.claims.length = 0;
      yield* s.sharingMail.trigger;
      yield* s.sharingMail.idle;
      expect(s.claims[0]).toBe(1_000);
      expect(attempts).toBe(1);
      yield* TestClock.adjust(1_000);
      yield* s.sharingMail.trigger;
      yield* s.sharingMail.idle;
      expect(attempts).toBe(1);
      s.claims.length = 0;
      yield* TestClock.adjust(mailRetryDelayMs(1) - 1_001);
      expect(s.claims).toEqual([]);
      yield* TestClock.adjust(1);
      yield* s.sharingMail.idle;
      expect(s.claims[0]).toBe(1_000 + mailRetryDelayMs(1));
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
