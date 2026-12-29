import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { member, organization } from "../organizations/schema";
import {
  claimDeletion,
  deletionSchedule,
  deletionStep,
  organizationOwners,
  recordDeletionNotice,
  type DeletionRow,
} from "./deletion";
import { organizationBilling } from "./schema";
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const hour = 60 * 60_000;
const day = 24 * hour;
const now = new Date("2026-12-07T12:00:00.000Z");
const at = (ms: number) => new Date(now.getTime() + ms);

function row(change: Partial<DeletionRow>): DeletionRow {
  return {
    organizationId: "org-a",
    trialEndsAt: now,
    complimentary: false,
    complimentaryUntil: null,
    subscriptionStatus: null,
    subscriptionEndedAt: null,
    everPaid: false,
    notifiedLockAt: null,
    finalWarningSentAt: null,
    deletionLeaseUntil: null,
    ...change,
  };
}
const step = (facts: DeletionRow, time: Date) => {
  const next = deletionStep(facts, time);
  return next && { kind: next.kind, at: next.at };
};

test("a trial that never paid: locked mail an hour after the lock, final warning on day 5, purge on day 7", () => {
  const trial = row({ trialEndsAt: at(3 * day) });
  // The trial's end is when to look again.
  expect(step(trial, now)).toEqual({ kind: "lock_notice", at: at(3 * day + hour) });
  const locked = row({});
  expect(step(locked, at(1))).toEqual({ kind: "lock_notice", at: at(hour) });
  const notified = row({ notifiedLockAt: now });
  expect(step(notified, at(hour))).toEqual({ kind: "final_warning", at: at(5 * day) });
  const warned = row({ notifiedLockAt: now, finalWarningSentAt: at(5 * day) });
  expect(step(warned, at(5 * day))).toEqual({ kind: "purge", at: at(7 * day) });
  expect(deletionStep(warned, at(7 * day - 1000))!.access.state).toBe("locked");
  expect(deletionStep(warned, at(7 * day))!.access.state).toBe("deletion_due");
});

test("a paid subscription that ended: final warning on day 28, purge on day 30", () => {
  const ended = { everPaid: true, subscriptionStatus: "canceled" as const };
  const lockedAt = at(-20 * day);
  const paid = row({ ...ended, trialEndsAt: at(-60 * day), subscriptionEndedAt: lockedAt });
  expect(step(paid, now)).toEqual({ kind: "lock_notice", at: at(-20 * day + hour) });
  const notified = row({ ...paid, notifiedLockAt: lockedAt });
  expect(step(notified, now)).toEqual({ kind: "final_warning", at: at(8 * day) });
  const warned = row({ ...notified, finalWarningSentAt: at(8 * day) });
  expect(step(warned, at(8 * day))).toEqual({ kind: "purge", at: at(10 * day) });
});

test("a final warning sent late moves the purge to 2 days after it; one due at once goes out alone", () => {
  // The schedule found the lock only on day 6: the final warning replaces the locked mail.
  const late = row({});
  expect(step(late, at(6 * day))).toEqual({ kind: "final_warning", at: at(5 * day) });
  const warned = row({ notifiedLockAt: now, finalWarningSentAt: at(6 * day) });
  expect(step(warned, at(7 * day))).toEqual({ kind: "purge", at: at(8 * day) });
});

test("a new lock period starts over; a lease delays the step; open and complimentary rows have none", () => {
  // Notified for a lock that ended by payment; this lock started later.
  const again = row({
    everPaid: true,
    subscriptionStatus: "canceled",
    subscriptionEndedAt: at(10 * day),
    notifiedLockAt: now,
    finalWarningSentAt: at(5 * day),
  });
  expect(step(again, at(10 * day))).toEqual({ kind: "lock_notice", at: at(10 * day + hour) });
  expect(step(row({ deletionLeaseUntil: at(2 * hour) }), now)).toEqual({
    kind: "lock_notice",
    at: at(2 * hour),
  });
  expect(deletionStep(row({ subscriptionStatus: "active" }), at(60 * day))).toBeNull();
  expect(deletionStep(row({ subscriptionStatus: "past_due" }), at(60 * day))).toBeNull();
  expect(deletionStep(row({ complimentary: true }), at(60 * day))).toBeNull();
  // A complimentary period that ended locks the workspace, but an operator decides about deletion.
  expect(
    deletionStep(row({ complimentary: true, complimentaryUntil: now }), at(60 * day)),
  ).toBeNull();
});

describe("persisted deletion scheduling", () => {
  const f = setupDatabase();

  test("one read returns only five deadlines and a lookahead, with leases and late warnings", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `billing-${i}`);
    await f.db.insert(organization).values(ids.map((id) => ({ id, name: id, slug: id })));
    await f.db.insert(organizationBilling).values(
      ids.map((organizationId, i) => ({
        organizationId,
        trialEndsAt: at(-10 * day),
        notifiedLockAt: at(-10 * day),
        finalWarningSentAt: i === 0 ? at(-day) : at(-5 * day),
        deletionLeaseUntil: i === 1 ? at(hour) : null,
      })),
    );
    const { result, statements } = await measureDatabaseWork(() =>
      deletionSchedule(f.db, now, hour, 6),
    );
    expect(statements).toBe(1);
    expect(result.map((entry) => entry.organizationId)).toEqual(ids.slice(2, 8));
    expect(result.every(({ step }) => step.kind === "purge" && +step.at === +at(-3 * day))).toBe(
      true,
    );
  });

  test("one schedule read orders steps by deadline and applies the horizon to trial ends", async () => {
    await f.db.insert(organizationBilling).values([
      // Due for its final warning.
      { organizationId: f.orgA, trialEndsAt: at(-6 * day), notifiedLockAt: at(-6 * day) },
      // A trial that ends within the horizon.
      { organizationId: f.orgB, trialEndsAt: at(30 * 60_000) },
    ]);
    const { result, statements } = await measureDatabaseWork(() =>
      deletionSchedule(f.db, now, hour, 6),
    );
    expect(statements).toBe(1);
    expect(
      result.map(({ organizationId, step: { kind, at } }) => ({ organizationId, kind, at })),
    ).toEqual([
      { organizationId: f.orgA, kind: "final_warning", at: at(-day) },
      { organizationId: f.orgB, kind: "lock_notice", at: at(90 * 60_000) },
    ]);
    expect(
      (await deletionSchedule(f.db, at(-2 * hour), hour, 6)).map((row) => row.organizationId),
    ).toEqual([f.orgA]);
    await f.db.update(organizationBilling).set({ subscriptionStatus: "active", everPaid: true });
    expect(await deletionSchedule(f.db, now, hour, 6)).toEqual([]);
  });

  test("only one of two concurrent claims gets the row, and a notice is recorded only under the lease", async () => {
    await f.db.insert(organizationBilling).values({ organizationId: f.orgA, trialEndsAt: now });
    const lease = (instance: number) => at(hour + instance);
    const claims = await Promise.all([1, 2].map((i) => claimDeletion(f.db, f.orgA, now, lease(i))));
    const winners = claims.flatMap((claim, index) => (claim ? [index + 1] : []));
    expect(winners).toHaveLength(1);
    const loser = winners[0] === 1 ? 2 : 1;
    const notice = { notifiedLockAt: now, finalWarningSentAt: null };
    expect(await recordDeletionNotice(f.db, f.orgA, lease(loser), notice)).toBe(false);
    expect(await recordDeletionNotice(f.db, f.orgA, lease(winners[0]!), notice)).toBe(true);
    // The lease ended with the record, so the next step can be claimed.
    expect(await claimDeletion(f.db, f.orgA, now, lease(3))).toMatchObject({ notifiedLockAt: now });
  });

  test("owners are the members with the owner role, read with the organization's name", async () => {
    expect(await organizationOwners(f.db, f.orgA)).toEqual({
      name: "A",
      emails: ["alice@example.com"],
    });
    expect(await organizationOwners(f.db, "missing")).toBeNull();
  });

  test("deletion notices include multi-role owners and exclude similar role names", async () => {
    await f.db.update(member).set({ role: "admin, owner ,member" }).where(eq(member.id, "alice-a"));
    await f.db.update(member).set({ role: "admin,co-owner" }).where(eq(member.id, "bob-a"));

    expect((await organizationOwners(f.db, f.orgA))?.emails).toEqual(["alice@example.com"]);
  });
});
