import { readResult } from "@substrate/contracts/http-result";
import type { PresencePreferences } from "@substrate/contracts/presence";

import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { isPresencePreferencesKey, queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export const presencePreferencesOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.presencePreferences(organizationId),
    queryFn: async ({ signal }) =>
      (
        await readResult(
          api.presence.preferences.$get({ query: { organizationId } }, { init: { signal } }),
        )
      ).preferences,
  });

export function useUpdatePresencePreferences(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: Partial<PresencePreferences>) =>
      (await readResult(api.presence.preferences.$patch({ json: { organizationId, ...change } })))
        .preferences,
    onSuccess: (preferences, change) => {
      void updatedPresencePreferences(client, organizationId, preferences, change);
    },
  });
}

/** Stores the saved preferences; a mode change also stales other workspaces' preferences. */
export function updatedPresencePreferences(
  client: QueryClient,
  organizationId: string,
  preferences: PresencePreferences,
  change: Partial<PresencePreferences>,
) {
  client.setQueryData(queryKeys.presencePreferences(organizationId), preferences);
  if (change.mode === undefined && change.expiresAt === undefined) return Promise.resolve();
  return invalidateTargets(
    client,
    client
      .getQueryCache()
      .findAll({
        predicate: (query) =>
          isPresencePreferencesKey(query.queryKey) && query.queryKey[1] !== organizationId,
      })
      .map(({ queryKey }) => ({ queryKey, exact: true })),
  );
}
