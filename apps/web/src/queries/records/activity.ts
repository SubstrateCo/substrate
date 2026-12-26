import type { ActivityCursor, ActivityPage } from "@substrate/contracts/activity";
import { readResult } from "@substrate/contracts/http-result";

import { infiniteQueryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { api } from "@/api/client";

/** Any record's activity, newest first, a page at a time. */
export const recordActivityOptions = (organizationId: string, entityId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.activity(organizationId, entityId),
    // SAFETY: The first page has no cursor. Later pages use the server's timestamp and ID pair.
    initialPageParam: null as ActivityCursor | null,
    queryFn: ({ signal, pageParam }): Promise<ActivityPage> =>
      readResult(
        api.context.activity.$get(
          {
            query: {
              organizationId,
              entityId,
              limit: "20",
              beforeCreatedAt: pageParam?.createdAt,
              beforeId: pageParam?.id,
            },
          },
          { init: { signal } },
        ),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    retry: false,
    meta: { refreshError: "Couldn’t refresh activity" },
  });
