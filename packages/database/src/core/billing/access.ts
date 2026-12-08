import { billingAccess, trialEnd, type BillingFacts } from "@substrate/contracts/billing";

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

/** A missing billing row still has the original trial, never an unlimited grant. */
export function billingFacts(row: FactRow | null, createdAt?: Date): BillingFacts | null {
  if (!row?.organizationId)
    return createdAt
      ? {
          trialEndsAt: trialEnd(createdAt),
          complimentary: false,
          complimentaryUntil: null,
          subscriptionStatus: null,
          subscriptionEndedAt: null,
          everPaid: false,
        }
      : null;
  return {
    trialEndsAt: row.trialEndsAt,
    complimentary: row.complimentary ?? false,
    complimentaryUntil: row.complimentaryUntil,
    subscriptionStatus: row.subscriptionStatus,
    subscriptionEndedAt: row.subscriptionEndedAt,
    everPaid: row.everPaid ?? false,
  };
}

/** Whether the organization's original trial or an explicit grant still allows access. */
export function billingOpen(facts: BillingFacts | null, now: Date) {
  return !!facts && billingAccess(facts, now).open;
}

export function requireBillingAccess(facts: BillingFacts | null, now: Date) {
  if (!billingOpen(facts, now)) throw new BillingRequiredError();
}
