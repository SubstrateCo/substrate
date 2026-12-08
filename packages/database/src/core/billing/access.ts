import { billingAccess, type BillingFacts } from "@substrate/contracts/billing";

import { organizationBilling } from "./schema";

/** The workspace is locked until its owner pays. */
export class BillingRequiredError extends Error {
  constructor() {
    super("This workspace is locked until its owner subscribes.");
    this.name = "BillingRequiredError";
  }
}

/** The columns `billingFacts` reads. Select them through a left join on `organizationBilling`. */
export const billingFactColumns = {
  organizationId: organizationBilling.organizationId,
  trialEndsAt: organizationBilling.trialEndsAt,
  complimentary: organizationBilling.complimentary,
  complimentaryUntil: organizationBilling.complimentaryUntil,
  subscriptionStatus: organizationBilling.subscriptionStatus,
  subscriptionEndedAt: organizationBilling.subscriptionEndedAt,
  everPaid: organizationBilling.everPaid,
};

type FactRow = {
  [K in keyof typeof billingFactColumns]: (typeof billingFactColumns)[K]["_"]["data"] | null;
};

/** The facts of a left-joined billing row, or null when the organization has none yet. */
export function billingFacts(row: FactRow | null): BillingFacts | null {
  if (!row?.organizationId) return null;
  return {
    trialEndsAt: row.trialEndsAt,
    complimentary: row.complimentary ?? false,
    complimentaryUntil: row.complimentaryUntil,
    subscriptionStatus: row.subscriptionStatus,
    subscriptionEndedAt: row.subscriptionEndedAt,
    everPaid: row.everPaid ?? false,
  };
}

/**
 * Whether members may use the workspace. An organization without a billing row is open: every
 * organization gets one when it is created or by the launch backfill, and the billing read creates
 * a missing one with the trial counted from the organization's creation. Failing closed would lock
 * a new organization out when its creation hook failed, with no way to pay.
 */
export function billingOpen(facts: BillingFacts | null, now: Date) {
  return !facts || billingAccess(facts, now).open;
}

export function requireBillingAccess(facts: BillingFacts | null, now: Date) {
  if (!billingOpen(facts, now)) throw new BillingRequiredError();
}
