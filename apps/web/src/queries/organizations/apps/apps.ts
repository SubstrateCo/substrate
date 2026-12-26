import { readResult } from "@substrate/contracts/http-result";

import { queryOptions, skipToken } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useQueryDataMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";

/** While realtime is `live`, organization hints refresh the settings, so they poll only as a fallback. */
export const organizationAppsOptions = (
  organizationId: string | null | undefined,
  userId: string,
  live = false,
) =>
  queryOptions({
    queryKey: queryKeys.organizationApps(organizationId ?? "", userId),
    queryFn: organizationId
      ? ({ signal }) =>
          readResult(
            api.organizations.apps.$get({ query: { organizationId } }, { init: { signal } }),
          )
      : skipToken,
    refetchInterval: live ? false : 5 * 60_000,
    retry: false,
    meta: { refreshError: "Couldn’t refresh apps" },
  });

export function useUpdateOrganizationApps(
  organizationId: string,
  userId: string,
  options?: { errorMessage?: string },
) {
  return useQueryDataMutation(
    queryKeys.organizationApps(organizationId, userId),
    (enabledApps: Parameters<typeof api.organizations.apps.$patch>[0]["json"]["enabledApps"]) =>
      readResult(api.organizations.apps.$patch({ json: { organizationId, enabledApps } })),
    options,
  );
}
