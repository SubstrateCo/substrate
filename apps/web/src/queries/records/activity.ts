import type { RecordActivityCursor } from "@substrate/contracts/activity";

import { infiniteQueryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getRecordActivity } from "@/api/records/activity";

export const recordActivityOptions = (organizationId: string, entityId: string, contact = false) =>
  // oxlint-disable-next-line @tanstack/query/exhaustive-deps -- The entity ID decides the record kind; contact only picks its endpoint, so both share one cache entry.
  infiniteQueryOptions({
    queryKey: queryKeys.recordActivity(organizationId, entityId),
    // SAFETY: The first page has no cursor. Later pages use the server's timestamp and ID pair.
    initialPageParam: null as RecordActivityCursor | null,
    queryFn: ({ signal, pageParam }) =>
      getRecordActivity({ data: { organizationId, entityId, contact, before: pageParam }, signal }),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    retry: false,
  });
