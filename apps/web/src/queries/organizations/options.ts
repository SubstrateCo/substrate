import { queryOptions, skipToken, type QueryKey } from "@tanstack/react-query";

import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";
import { getCurrentOrganization } from "@/api/organizations/requests";
import { queryKeys } from "@/queries/keys";

export const organizationsQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.organizations,
    queryFn: async ({ signal }) =>
      unwrap(await authClient.organization.list({ fetchOptions: { signal } })),
  });

export const organizationQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.organizationDetail(organizationId),
    staleTime: 30_000,
    queryFn: async ({ signal }) =>
      unwrap(
        await authClient.organization.getFullOrganization({
          query: { organizationId },
          fetchOptions: { signal },
        }),
      ),
    retry: false,
    meta: { refreshError: "Couldn’t refresh the organization" },
  });

/**
 * The read that writes this query's data along with its own, when there is one: the current
 * workspace's response carries the app settings, and its query writes every apps query of the
 * workspace.
 */
export function writtenAlongBy(queryKey: QueryKey): QueryKey | undefined {
  const [root, organizationId, part] = queryKey;
  if (root !== queryKeys.organizations[0] || part !== "apps") return undefined;
  return queryKeys.organizationSummary(String(organizationId));
}

export const currentOrganizationQueryOptions = (organizationId: string | null | undefined) =>
  queryOptions({
    queryKey: queryKeys.organizationSummary(organizationId ?? ""),
    // The response carries the app settings too: they refresh every apps query of the workspace.
    queryFn: organizationId
      ? async ({ signal, client }) => {
          const current = await getCurrentOrganization({ data: { organizationId }, signal });
          client.setQueriesData(
            { queryKey: queryKeys.organizationApps(organizationId) },
            current.apps,
          );
          return current;
        }
      : skipToken,
    retry: false,
  });
