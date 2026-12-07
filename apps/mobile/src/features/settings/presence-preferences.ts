import { readResult } from "@substrate/contracts/http-result";
import type { PresencePreferences, PresenceState } from "@substrate/contracts/presence";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { queryKeys, type QueryScope } from "@/queries/keys";

export const presencePreferencesKey = (scope: QueryScope) =>
  [...queryKeys.workspace(scope), "presence-preferences"] as const;

/** The person's availability and sharing choices in this workspace. */
export function usePresencePreferences(scope: QueryScope) {
  return useQuery({
    queryKey: presencePreferencesKey(scope),
    queryFn: async ({ signal }) =>
      (
        await readResult(
          api.presence.preferences.$get(
            { query: { organizationId: scope.organizationId } },
            { init: { signal } },
          ),
        )
      ).preferences,
  });
}

export function useUpdatePresencePreferences(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: Partial<PresencePreferences>) =>
      (
        await readResult(
          api.presence.preferences.$patch({
            json: { organizationId: scope.organizationId, ...change },
          }),
        )
      ).preferences,
    onSuccess: (preferences) => client.setQueryData(presencePreferencesKey(scope), preferences),
  });
}

/**
 * The person's own presence as others see it, from their choice: away or offline when they set
 * it, otherwise active while the app is open.
 */
export function ownPresence(
  preferences: PresencePreferences | undefined,
): PresenceState | "unknown" {
  if (!preferences) return "unknown";
  if (preferences.mode === "offline") return "offline";
  if (preferences.mode === "away") return "away";
  return "active";
}
