import { readResult } from "@substrate/contracts/http-result";

import { useMutation } from "@tanstack/react-query";

import { api } from "@/api/client";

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
