import { readResult } from "@substrate/contracts/http-result";

import { useQuery } from "@tanstack/react-query";

import { shift } from "./dates";
import { api } from "@/api/client";
import { queryKeys, type QueryScope } from "@/queries/keys";

export function useEvents(scope: QueryScope, first: Date, last: Date) {
  // Include UTC all-day boundaries even when local midnight falls on another UTC date.
  const range = { from: shift(first, -1).toISOString(), until: shift(last, 2).toISOString() };
  return useQuery({
    queryKey: queryKeys.list(scope, "calendar", range),
    queryFn: ({ signal }) =>
      readResult(
        api.calendar.events.$get(
          { query: { organizationId: scope.organizationId, ...range } },
          { init: { signal } },
        ),
      ),
    select: (events) =>
      events
        .filter((event) => event.status !== "cancelled" && event.selfResponseStatus !== "declined")
        .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
  });
}

export function useEvent(scope: QueryScope, entityId: string) {
  return useQuery({
    queryKey: queryKeys.detail(scope, "calendar", entityId),
    queryFn: ({ signal }) =>
      readResult(
        api.calendar.events[":entityId"].$get(
          { param: { entityId }, query: { organizationId: scope.organizationId } },
          { init: { signal } },
        ),
      ),
    staleTime: 60000,
    retry: false,
  });
}
