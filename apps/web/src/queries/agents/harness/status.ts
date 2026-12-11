import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { harnessBridge, withHarnessSession } from "@/lib/desktop/bridges";

async function readStatus(organizationId: string, refresh = false) {
  const bridge = harnessBridge();
  if (!bridge) throw new Error("Open Substrate on your desktop to check harnesses.");
  const result = await bridge.status(refresh ? { refresh: true } : undefined);
  if (result.connected && result.organizationId === organizationId) return result.harnesses ?? [];
  return withHarnessSession(
    organizationId,
    async (current) =>
      (await current.status(refresh ? { refresh: true } : undefined)).harnesses ?? [],
  );
}

export const harnessStatusQueryOptions = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.harnessStatus(userId, organizationId),
    staleTime: (query) => {
      const checkedAt =
        query.state.data?.reduce(
          (oldest, entry) => Math.min(oldest, entry.checkedAt ?? oldest),
          query.state.dataUpdatedAt,
        ) ?? query.state.dataUpdatedAt;
      return Math.max(0, 60_000 - (query.state.dataUpdatedAt - checkedAt));
    },
    retry: false,
    queryFn: () => readStatus(organizationId),
  });

/** A user-requested recheck bypasses native caches, unlike reading the current snapshot. */
export function useHarnessRecheck(userId: string, organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => readStatus(organizationId, true),
    onSuccess: () =>
      Promise.all([
        // Read the current snapshot again: a hint may have overtaken the refresh response.
        client.resetQueries({
          queryKey: queryKeys.harnessStatus(userId, organizationId),
          exact: true,
        }),
        client.resetQueries({ queryKey: queryKeys.allHarnessModels(userId) }),
      ]),
  });
}
