import { readResult } from "@substrate/contracts/http-result";

import { queryOptions, useMutation } from "@tanstack/react-query";

import { api } from "@/api/client";
import { queryKeys } from "@/queries/keys";

/**
 * The workspace's billing. A locked workspace has no realtime connection, so its screen reads this
 * again when the window regains focus, for example after the owner paid.
 */
export const billingQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.organizationBilling(organizationId),
    queryFn: ({ signal }) =>
      readResult(api.billing.$get({ query: { organizationId } }, { init: { signal } })),
    retry: false,
    refetchOnWindowFocus: "always",
  });

/**
 * Opens the workspace's Stripe page. The desktop app opens it in the system browser (the window
 * sends every outside navigation there); a browser leaves for Stripe. Stripe returns through the
 * desktop handoff, and the app reads billing again when its window regains focus.
 */
export function useBillingPayment(organizationId: string) {
  return useMutation({
    mutationFn: () => readResult(api.billing.session.$post({ json: { organizationId } })),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}
