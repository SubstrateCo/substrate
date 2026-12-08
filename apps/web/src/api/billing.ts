import { readResult } from "@substrate/contracts/http-result";

import { api } from "./client";

export const getBilling = (organizationId: string, signal: AbortSignal) =>
  readResult(api.billing.$get({ query: { organizationId } }, { init: { signal } }));

/** A Stripe Checkout or customer portal URL for the workspace's owner. */
export const openBillingSession = (organizationId: string) =>
  readResult(api.billing.session.$post({ json: { organizationId } }));
