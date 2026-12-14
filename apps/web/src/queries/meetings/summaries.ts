import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { getCallSummaries } from "@/api/meetings/requests";
import { queryKeys } from "@/queries/keys";

export const callSummariesOptions = (organizationId: string, live = false) =>
  queryOptions({
    queryKey: queryKeys.conversationCalls(organizationId),
    queryFn: ({ signal }) => getCallSummaries({ data: { organizationId }, signal }),
    staleTime: 30_000,
    refetchInterval: (query) => (isAccessFailure(query.state.error) || live ? false : 30_000),
    retry: (failures, error) => failures < 1 && !isAccessFailure(error),
    meta: { refreshError: "Couldn’t refresh running calls" },
  });
