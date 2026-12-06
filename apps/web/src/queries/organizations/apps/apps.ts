import { queryOptions, skipToken, useMutation, useQueryClient } from "@tanstack/react-query";

import { getOrganizationApps, updateOrganizationApps } from "@/api/organizations/apps";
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
      ? ({ signal }) => getOrganizationApps({ data: { organizationId }, signal })
      : skipToken,
    refetchInterval: live ? false : 5 * 60_000,
    retry: false,
    meta: { refreshError: "Couldn’t refresh apps" },
  });

export function useUpdateOrganizationApps(organizationId: string, userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (
      enabledApps: Parameters<typeof updateOrganizationApps>[0]["data"]["enabledApps"],
    ) => updateOrganizationApps({ data: { organizationId, enabledApps } }),
    onSuccess: (settings) => {
      client.setQueryData(queryKeys.organizationApps(organizationId, userId), settings);
    },
  });
}
