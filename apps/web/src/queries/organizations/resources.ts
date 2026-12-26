import { readResult } from "@substrate/contracts/http-result";
import type { ManagedResource, ResourceAction } from "@substrate/contracts/organizations/resources";

import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useInvalidatingMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export const managedResourcesQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.managedResources(organizationId),
    queryFn: ({ signal }) =>
      readResult(
        api.organizations.resources.$get({ query: { organizationId } }, { init: { signal } }),
      ),
    retry: false,
    meta: { refreshError: "Couldn’t refresh resources" },
  });

export function useManageResource(organizationId: string) {
  return useInvalidatingMutation(
    ({ resource, action }: { resource: ManagedResource; action: ResourceAction }) =>
      readResult(
        api.organizations.resources.$post({
          json: { organizationId, entityId: resource.entityId, type: resource.type, action },
        }),
      ),
    (client) => invalidateManagedResource(client, organizationId),
  );
}

export function invalidateManagedResource(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.organization(organizationId) }]);
}
