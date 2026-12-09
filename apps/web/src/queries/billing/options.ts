import { queryOptions } from "@tanstack/react-query";

import { getBilling } from "@/api/billing";
import { queryKeys } from "@/queries/keys";

/**
 * The workspace's billing. A locked workspace has no realtime connection, so its screen reads this
 * again when the window regains focus (the query default), for example after the owner paid.
 */
export const billingQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.organizationBilling(organizationId),
    queryFn: ({ signal }) => getBilling(organizationId, signal),
    retry: false,
  });
