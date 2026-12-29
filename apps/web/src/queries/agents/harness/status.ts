import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { readDeviceHarnessStatus } from "@/api/device/harness";

export const harnessStatusQueryOptions = (
  userId: string,
  organizationId: string,
  deviceId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.harnessStatus(userId, organizationId, deviceId),
    staleTime: (query) => {
      const checkedAt =
        query.state.data?.reduce(
          (oldest, entry) => Math.min(oldest, entry.checkedAt ?? oldest),
          query.state.dataUpdatedAt,
        ) ?? query.state.dataUpdatedAt;
      return Math.max(0, 60_000 - (query.state.dataUpdatedAt - checkedAt));
    },
    retry: false,
    queryFn: () => readDeviceHarnessStatus(organizationId, false, deviceId),
  });

/** A user-requested recheck bypasses native caches, unlike reading the current snapshot. */
export function useHarnessRecheck(userId: string, organizationId: string, deviceId?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => readDeviceHarnessStatus(organizationId, true, deviceId),
    onSuccess: () =>
      Promise.all([
        client.resetQueries({
          queryKey: queryKeys.harnessStatus(userId, organizationId, deviceId),
          exact: true,
        }),
        client.resetQueries({ queryKey: queryKeys.allHarnessModels(userId) }),
      ]),
  });
}
