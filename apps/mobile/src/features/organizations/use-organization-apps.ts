import type { AppId } from "@substrate/contracts/apps";
import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { queryKeys, type QueryScope } from "@/queries/keys";

/** Turns workspace apps on or off for everyone, and stores the saved settings. */
export function useUpdateOrganizationApps(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabledApps: AppId[]) =>
      readResult(
        api.organizations.apps.$patch({
          json: { organizationId: scope.organizationId, enabledApps },
        }),
      ),
    onSuccess: (settings) => client.setQueryData(queryKeys.apps(scope), settings),
  });
}
