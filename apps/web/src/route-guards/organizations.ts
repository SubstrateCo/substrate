import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";

import { isAccessFailure, isBillingRequired } from "@/api/access-failure";
import { queryKeys } from "@/queries/keys";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { trialExpiryDelay } from "@/queries/organizations/trial-expiry";

const trustUntilInvalidated = { staleTime: Infinity };

export async function requireActiveOrganization(
  queryClient: QueryClient,
  organizationId: string | null | undefined,
  options?: {
    redirectTo?: "/organizations" | "/onboarding";
    fresh?: boolean;
    /** Seeds this person's app settings from the same response, so the frame need not read them. */
    userId?: string;
  },
) {
  const redirectTo = options?.redirectTo ?? "/organizations";
  if (!organizationId) throw redirect({ to: redirectTo });
  try {
    const query = currentOrganizationQueryOptions(organizationId);
    const cached = queryClient.getQueryState(query.queryKey);
    const trialExpired = trialExpiryDelay(cached?.data?.billing, cached?.dataUpdatedAt ?? 0) === 0;
    const organization = await queryClient.query(
      options?.fresh || trialExpired
        ? { ...query, staleTime: 0 }
        : { ...query, ...trustUntilInvalidated },
    );
    const apps = options?.userId && queryKeys.organizationApps(organizationId, options.userId);
    if (apps && queryClient.getQueryData(apps) === undefined)
      queryClient.setQueryData(apps, organization.apps);
    return { organizationId, organization };
  } catch (error) {
    if (error instanceof Error && isBillingRequired(error))
      throw redirect({ to: "/billing-locked" });
    if (error instanceof Error && isAccessFailure(error)) throw redirect({ to: redirectTo });
    throw error;
  }
}
