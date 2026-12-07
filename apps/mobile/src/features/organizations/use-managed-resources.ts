import { readResult } from "@substrate/contracts/http-result";
import type { ManagedResource, ResourceAction } from "@substrate/contracts/organizations/resources";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { queryKeys, type QueryScope } from "@/queries/keys";

const resourcesKey = (scope: QueryScope) => [...queryKeys.workspace(scope), "resources"] as const;

/** Projects, CRM records, tables and interfaces that admins can archive or delete. */
export function useManagedResources(scope: QueryScope) {
  return useQuery({
    queryKey: resourcesKey(scope),
    retry: false,
    queryFn: ({ signal }) =>
      readResult(
        api.organizations.resources.$get(
          { query: { organizationId: scope.organizationId } },
          { init: { signal } },
        ),
      ),
  });
}

export function useManageResource(scope: QueryScope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ resource, action }: { resource: ManagedResource; action: ResourceAction }) =>
      readResult(
        api.organizations.resources.$post({
          json: {
            organizationId: scope.organizationId,
            entityId: resource.entityId,
            type: resource.type,
            action,
          },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: resourcesKey(scope) }),
  });
}
