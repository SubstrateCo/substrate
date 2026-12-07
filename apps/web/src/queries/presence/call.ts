import { queryOptions } from "@tanstack/react-query";

import { getPresenceCall } from "@/api/presence/call";
import { queryKeys } from "@/queries/keys";

/**
 * Where a person's call is. Presence says whether they are in one; this is read only to show
 * where, so it stays fresh briefly and nothing else refreshes it.
 */
export const presenceCallOptions = (organizationId: string, actorId: string) =>
  queryOptions({
    queryKey: queryKeys.presenceCall(organizationId, actorId),
    queryFn: ({ signal }) => getPresenceCall({ data: { organizationId, actorId }, signal }),
    staleTime: 10_000,
  });
