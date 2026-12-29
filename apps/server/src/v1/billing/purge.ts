import { readOrganizationBilling, type Database } from "@substrate/database/trusted";

import type { PurgeMode } from "../organizations/purge-service";
import type { StripeBillingWorkService } from "./stripe-billing";

export function createBillingAccountRelease(
  db: Database,
  stripe: StripeBillingWorkService | undefined,
) {
  if (stripe)
    return (organizationId: string, mode: PurgeMode = "explicit") =>
      stripe.releaseBillingForPurge(organizationId, mode);
  return async (organizationId: string) => {
    const billing = await readOrganizationBilling(db, organizationId);
    if (billing?.stripeCustomerId || billing?.stripeSubscriptionId)
      throw new Error(
        "Stripe must be configured before purging an organization with billing resources.",
      );
  };
}
