import type { ActivityCursor } from "@substrate/contracts/activity";

import { infiniteQueryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getActivity } from "@/api/records/activity";

/** Any record's activity, newest first, a page at a time. */
export const recordActivityOptions = (organizationId: string, entityId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.activity(organizationId, entityId),
    // SAFETY: The first page has no cursor. Later pages use the server's timestamp and ID pair.
    initialPageParam: null as ActivityCursor | null,
    queryFn: ({ signal, pageParam }) =>
      getActivity({ data: { organizationId, entityId, before: pageParam }, signal }),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    retry: false,
    meta: { refreshError: "Couldn’t refresh activity" },
  });
