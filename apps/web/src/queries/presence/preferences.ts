import type { PresencePreferences } from "@substrate/contracts/presence";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { getPresencePreferences, updatePresencePreferences } from "@/api/presence/preferences";
import { isPresencePreferencesKey, queryKeys } from "@/queries/keys";

export const presencePreferencesOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.presencePreferences(organizationId),
    queryFn: ({ signal }) => getPresencePreferences({ data: { organizationId }, signal }),
  });

export function useUpdatePresencePreferences(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: Partial<PresencePreferences>) =>
      updatePresencePreferences({ data: { organizationId, ...change } }),
    onSuccess: (preferences, change) => {
      client.setQueryData(queryKeys.presencePreferences(organizationId), preferences);
      if (change.mode !== undefined || change.expiresAt !== undefined)
        void client.invalidateQueries({
          predicate: (query) =>
            isPresencePreferencesKey(query.queryKey) && query.queryKey[1] !== organizationId,
        });
    },
  });
}
