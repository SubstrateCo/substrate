import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { listExternalAssistants } from "@/api/external-assistants/requests";
import { queryKeys } from "@/queries/keys";

export const externalAssistantsQueryOptions = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.externalAssistants(userId, organizationId),
    queryFn: ({ signal }) => listExternalAssistants(signal),
    meta: { refreshError: "Couldn’t refresh assistants" },
  });

/**
 * The list for the owner's status line in a person card. Only the owner sees that line, so only
 * the owner loads the list, and only when it is not cached: one request, shared with the Agents
 * area, and no request on later hovers.
 */
export function ownAssistantStatusQueryOptions(
  queryClient: QueryClient,
  { userId, organizationId, isOwner }: { userId: string; organizationId: string; isOwner: boolean },
) {
  const options = externalAssistantsQueryOptions(userId, organizationId);
  const cached = queryClient.getQueryData(options.queryKey) !== undefined;
  return { ...options, enabled: isOwner && !cached };
}
