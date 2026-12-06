import type { Committed } from "@substrate/database";
import { mailRetryDelayMs } from "@substrate/database/messaging";

import { connectionRepository } from "../../../../../../packages/database/src/core/connections/repository";
import { setupDatabase } from "../../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../../packages/database/src/testing/queries";
import { fakeTimers } from "../../../shared/test-support";
import { createSharingMail } from "./mail";
import { expect, test } from "bun:test";

const f = setupDatabase();

const unexpectedMail = async () => {
  throw new Error("Sharing mail sends only sharing invitations.");
};

function setup(send: () => Promise<void>) {
  const clock = fakeTimers(0, () => sharingMail.idle());
  const claims: number[] = [];
  const { db } = recordQueries((query) => {
    if (query.includes("SKIP LOCKED")) claims.push(clock.timers.now());
  });
  const sharingMail = createSharingMail({
    db,
    mail: {
      resetPassword: unexpectedMail,
      verifyEmail: unexpectedMail,
      organizationInvitation: unexpectedMail,
      sharingInvitation: send,
    },
    publish: async <T>(committed: Committed<T>) => committed.result,
    timers: clock.timers,
  });
  return { clock, claims, sharingMail };
}

test("idle sharing mail claims at start and every 5 minutes, not every 30 s", async () => {
  const s = setup(async () => {});
  const stop = s.sharingMail.start();
  await s.clock.advance(10 * 60_000);
  expect(s.claims).toEqual([0, 300_000, 600_000]);
  await stop();
});

test("a new invitation is attempted when its write wakes the worker, and again when its retry is due", async () => {
  let attempts = 0;
  const s = setup(async () => {
    attempts++;
    throw new Error("SMTP unavailable");
  });
  const stop = s.sharingMail.start();
  await s.clock.advance(1_000);
  await f.verifyEmails();
  await connectionRepository(f.db, { userId: "alice", organizationId: f.orgA }).invite(
    "partner@example.com",
  );
  s.claims.length = 0;
  s.sharingMail.trigger();
  await s.clock.settle();
  expect(s.claims[0]).toBe(1_000);
  expect(attempts).toBe(1);
  // The failed attempt waits for its backoff, not for the backstop.
  s.claims.length = 0;
  await s.clock.advance(mailRetryDelayMs(1) - 1);
  expect(s.claims).toEqual([]);
  await s.clock.advance(1);
  expect(s.claims[0]).toBe(1_000 + mailRetryDelayMs(1));
  await stop();
});
