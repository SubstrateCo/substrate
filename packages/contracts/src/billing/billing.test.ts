import {
  billingAccess,
  billingNotice,
  canManageBilling,
  trialEnd,
  type BillingFacts,
} from "./billing";
import { expect, test } from "bun:test";

const day = 24 * 60 * 60_000;
const now = new Date("2026-12-07T12:00:00.000Z");
const at = (days: number) => new Date(now.getTime() + days * day);

const trial = (overrides: Partial<BillingFacts> = {}): BillingFacts => ({
  trialEndsAt: at(3),
  complimentary: false,
  complimentaryUntil: null,
  subscriptionStatus: null,
  subscriptionEndedAt: null,
  everPaid: false,
  ...overrides,
});

test("only owners of non-complimentary workspaces can manage billing, including while locked", () => {
  for (const state of ["trial", "active", "past_due", "locked", "deletion_due"] as const) {
    expect(canManageBilling({ owner: true, state })).toBe(true);
    expect(canManageBilling({ owner: false, state })).toBe(false);
  }
  expect(canManageBilling({ owner: true, state: "complimentary" })).toBe(false);
  expect(canManageBilling(undefined)).toBe(false);
});

test("a trial is open until it ends and locked from the moment it ends", () => {
  expect(billingAccess(trial(), now)).toMatchObject({ state: "trial", open: true, lockedAt: null });
  expect(billingAccess(trial({ trialEndsAt: new Date(now.getTime() + 1) }), now).state).toBe(
    "trial",
  );
  expect(billingAccess(trial({ trialEndsAt: now }), now)).toMatchObject({
    state: "locked",
    open: false,
    lockedAt: now,
    deletionDueAt: at(7),
  });
});

test("a trial that ended without payment is due for deletion 7 days after it ended", () => {
  const ended = trial({ trialEndsAt: at(-7) });
  expect(billingAccess(ended, new Date(now.getTime() - 1)).state).toBe("locked");
  expect(billingAccess(ended, now)).toMatchObject({
    state: "deletion_due",
    open: false,
    lockedAt: at(-7),
    deletionDueAt: now,
  });
});

test("a paying organization stays open, and stays open while Stripe retries a failed payment", () => {
  const ended = { trialEndsAt: at(-60), everPaid: true };
  expect(billingAccess(trial({ ...ended, subscriptionStatus: "active" }), now)).toMatchObject({
    state: "active",
    open: true,
    lockedAt: null,
  });
  expect(billingAccess(trial({ ...ended, subscriptionStatus: "past_due" }), now)).toMatchObject({
    state: "past_due",
    open: true,
  });
});

test("a cancelled subscription of a paying organization locks it for 30 days from its end", () => {
  const cancelled = trial({
    trialEndsAt: at(-90),
    subscriptionStatus: "canceled",
    subscriptionEndedAt: at(-29),
    everPaid: true,
  });
  expect(billingAccess(cancelled, now)).toMatchObject({
    state: "locked",
    open: false,
    lockedAt: at(-29),
    deletionDueAt: at(1),
  });
  expect(billingAccess(cancelled, at(1)).state).toBe("deletion_due");
});

test("subscriptions that Stripe has given up on do not keep the workspace open", () => {
  for (const subscriptionStatus of ["unpaid", "incomplete_expired", "paused"] as const)
    expect(
      billingAccess(
        trial({ trialEndsAt: at(-1), subscriptionStatus, subscriptionEndedAt: at(-2) }),
        now,
      ),
    ).toMatchObject({ state: "locked", lockedAt: at(-1), deletionDueAt: at(6) });
});

test("a Stripe trial or an unpaid first invoice does not extend our trial", () => {
  for (const subscriptionStatus of ["trialing", "incomplete"] as const) {
    expect(billingAccess(trial({ subscriptionStatus }), now).state).toBe("trial");
    expect(billingAccess(trial({ subscriptionStatus, trialEndsAt: now }), now).state).toBe(
      "locked",
    );
  }
});

test("a subscription cancelled during the trial leaves the rest of the trial", () => {
  const cancelled = trial({ subscriptionStatus: "canceled", subscriptionEndedAt: at(-1) });
  expect(billingAccess(cancelled, now).state).toBe("trial");
  expect(billingAccess(cancelled, at(3))).toMatchObject({ state: "locked", lockedAt: at(3) });
});

test("a complimentary organization is open with or without an expiry, whatever its other facts", () => {
  const lapsed = { trialEndsAt: at(-400), subscriptionStatus: "canceled" as const };
  expect(billingAccess(trial({ ...lapsed, complimentary: true }), now)).toMatchObject({
    state: "complimentary",
    open: true,
    deletionDueAt: null,
  });
  expect(
    billingAccess(trial({ ...lapsed, complimentary: true, complimentaryUntil: at(1) }), now),
  ).toMatchObject({ state: "complimentary", complimentaryUntil: at(1) });
});

test("an expired complimentary period locks the organization from its expiry", () => {
  const expired = trial({ trialEndsAt: null, complimentary: true, complimentaryUntil: now });
  expect(billingAccess(expired, now)).toMatchObject({
    state: "locked",
    open: false,
    lockedAt: now,
    deletionDueAt: at(7),
  });
  expect(billingAccess({ ...expired, everPaid: true }, now).deletionDueAt).toEqual(at(30));
  expect(
    billingAccess({ ...expired, subscriptionStatus: "active", everPaid: true }, now).state,
  ).toBe("active");
});

test("a lock starts at the latest end of the trial, the complimentary period and the subscription", () => {
  const facts = trial({
    trialEndsAt: at(-20),
    complimentary: true,
    complimentaryUntil: at(-10),
    subscriptionStatus: "canceled",
    subscriptionEndedAt: at(-15),
    everPaid: true,
  });
  expect(billingAccess(facts, now)).toMatchObject({ lockedAt: at(-10), deletionDueAt: at(20) });
});

test("a trial lasts 14 days from the organization's creation", () => {
  expect(trialEnd(now)).toEqual(at(14));
});

test.each([false, true])(
  "missing access-end dates cannot make an organization due for deletion (ever paid: %s)",
  (everPaid) => {
    const facts = trial({ trialEndsAt: null, everPaid });
    for (const elapsed of [0, 7, 30, 365]) {
      const checkedAt = at(elapsed);
      expect(billingAccess(facts, checkedAt)).toMatchObject({
        state: "locked",
        open: false,
        lockedAt: checkedAt,
        deletionDueAt: at(elapsed + (everPaid ? 30 : 7)),
      });
    }
  },
);

test("billing is set up while a subscription can continue, and not before setup or after it ended", () => {
  const setUp = (subscriptionStatus: BillingFacts["subscriptionStatus"]) =>
    billingNotice(trial({ subscriptionStatus }), now)?.billingSetUp;
  expect(setUp(null)).toBe(false);
  for (const status of ["trialing", "paused", "active", "past_due", "unpaid"] as const)
    expect(setUp(status)).toBe(true);
  for (const status of ["canceled", "incomplete_expired"] as const)
    expect(setUp(status)).toBe(false);
});
