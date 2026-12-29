import { z } from "zod";

const dayMs = 24 * 60 * 60_000;

/** A new organization's free trial. It needs no card. */
export const billingTrialDays = 14;
/** How long a locked organization waits for payment before it is due for deletion. */
export const billingLockDays = { neverPaid: 7, paid: 30 } as const;
export const billingNoteMaxLength = 500;

/** Stripe's statuses; an unsettled first asynchronous payment is kept incomplete for access. */
export const subscriptionStatuses = [
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];

/** Statuses of a subscription that has ended for good. It cannot be resumed or changed. */
export const endedSubscriptionStatuses = [
  "canceled",
  "incomplete_expired",
] as const satisfies SubscriptionStatus[];

/**
 * Statuses that keep a workspace open. `past_due` does: Stripe is still retrying the payment, and
 * it cancels the subscription when the retries run out.
 */
export const openSubscriptionStatuses = [
  "active",
  "past_due",
] as const satisfies SubscriptionStatus[];

/** The stored facts that decide an organization's access. */
export interface BillingFacts {
  trialEndsAt: Date | null;
  complimentary: boolean;
  complimentaryUntil: Date | null;
  subscriptionStatus: SubscriptionStatus | null;
  /** When the last subscription ended (Stripe `ended_at`). */
  subscriptionEndedAt: Date | null;
  everPaid: boolean;
}

export const billingStates = [
  "complimentary",
  "trial",
  "active",
  "past_due",
  "locked",
  "deletion_due",
] as const;
export type BillingState = (typeof billingStates)[number];

export interface BillingAccess {
  state: BillingState;
  /** Whether members may use the workspace. */
  open: boolean;
  trialEndsAt: Date | null;
  complimentaryUntil: Date | null;
  /** When access ended. Set only for `locked` and `deletion_due`. */
  lockedAt: Date | null;
  /** When the organization becomes due for deletion. Set only for `locked` and `deletion_due`. */
  deletionDueAt: Date | null;
}

const later = (dates: (Date | null)[]) =>
  dates.reduce<Date | null>((last, date) => (date && (!last || date > last) ? date : last), null);

/**
 * Derives an organization's access state from its stored facts at `now`. Every end time is
 * exclusive: a trial that ends at `now` has ended. A locked organization's lock starts when its
 * last grant of access ended (trial, complimentary period or subscription), and it is due for
 * deletion 7 days later, or 30 days later when it ever paid.
 */
export function billingAccess(facts: BillingFacts, now: Date): BillingAccess {
  const { trialEndsAt, complimentaryUntil } = facts;
  const base = { trialEndsAt, complimentaryUntil, lockedAt: null, deletionDueAt: null };
  if (facts.complimentary && (!complimentaryUntil || now < complimentaryUntil))
    return { ...base, state: "complimentary", open: true };
  if (openSubscriptionStatuses.some((status) => status === facts.subscriptionStatus))
    return {
      ...base,
      state: facts.subscriptionStatus === "active" ? "active" : "past_due",
      open: true,
    };
  if (trialEndsAt && now < trialEndsAt) return { ...base, state: "trial", open: true };
  const lockedAt =
    later([
      trialEndsAt,
      facts.complimentary ? complimentaryUntil : null,
      facts.subscriptionEndedAt,
    ]) ?? now;
  const graceDays = facts.everPaid ? billingLockDays.paid : billingLockDays.neverPaid;
  const deletionDueAt = new Date(lockedAt.getTime() + graceDays * dayMs);
  return {
    ...base,
    state: now < deletionDueAt ? "locked" : "deletion_due",
    open: false,
    lockedAt,
    deletionDueAt,
  };
}

/** The trial end of an organization created at `createdAt`. */
export function trialEnd(createdAt: Date) {
  return new Date(createdAt.getTime() + billingTrialDays * dayMs);
}

/**
 * What every window shows about billing, carried by the current-workspace read so that no extra
 * request is needed. Null when the organization has no billing row yet.
 */
export interface BillingNotice {
  state: BillingState;
  trialEndsAt: string | null;
  /**
   * Whether the organization has a Stripe subscription that can continue: billing setup is done.
   * Until then the owner is offered billing setup. A live subscription uses the portal, except
   * an incomplete first payment, which must finish in its original Checkout.
   */
  billingSetUp: boolean;
  /** The server's clock, so clients count days without trusting their own clock. */
  serverNow: string;
}

export function isBillingSetUp(status: SubscriptionStatus | null) {
  return status !== null && !endedSubscriptionStatuses.some((ended) => ended === status);
}

export function billingNotice(facts: BillingFacts | null, now: Date): BillingNotice | null {
  if (!facts) return null;
  const { state, trialEndsAt } = billingAccess(facts, now);
  return {
    state,
    trialEndsAt: trialEndsAt?.toISOString() ?? null,
    billingSetUp: isBillingSetUp(facts.subscriptionStatus),
    serverNow: now.toISOString(),
  };
}

const instant = z.iso.datetime();

/** `GET /v1/billing`: the active workspace's billing, for any member. */
export const billingView = z.object({
  state: z.enum(billingStates),
  billingSetUp: z.boolean(),
  trialEndsAt: instant.nullable(),
  complimentaryUntil: instant.nullable(),
  lockedAt: instant.nullable(),
  deletionDueAt: instant.nullable(),
  currentPeriodEnd: instant.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  /** Billed seats: the organization's members. */
  seats: z.number().int().min(0),
  /** Whether the caller is the organization's owner, who alone may pay. */
  owner: z.boolean(),
  /** The server's clock when it answered, so clients count days without trusting their own clock. */
  serverNow: instant,
});
export type BillingView = z.infer<typeof billingView>;

/** Only owners of non-complimentary workspaces may open a payment page, even while locked. */
export function canManageBilling(billing: Pick<BillingView, "owner" | "state"> | undefined) {
  return Boolean(billing?.owner && billing.state !== "complimentary");
}

/**
 * `POST /v1/billing/session`: a Stripe-hosted page for the owner. Checkout starts a subscription
 * when the workspace has none that can continue; the customer portal manages one that can.
 */
export const billingSessionView = z.object({
  kind: z.enum(["checkout", "portal"]),
  url: z.url({ protocol: /^https$/ }),
});
export type BillingSessionView = z.infer<typeof billingSessionView>;

/** Where Stripe sends the owner back: the app re-reads billing there. */
export const billingReturnPath = "/billing-locked";
