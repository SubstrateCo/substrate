import type { ManagedResource, ResourceAction } from "@substrate/contracts/organizations/resources";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { listManagedResources, manageOrganizationResource } from "@/api/organizations/requests";
import { queryKeys } from "@/queries/keys";

export const managedResourcesQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.managedResources(organizationId),
    queryFn: ({ signal }) => listManagedResources({ data: { organizationId }, signal }),
    retry: false,
  });

export function useManageResource(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ resource, action }: { resource: ManagedResource; action: ResourceAction }) =>
      manageOrganizationResource({
        data: { organizationId, entityId: resource.entityId, type: resource.type, action },
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.organization(organizationId) }),
  });
}
