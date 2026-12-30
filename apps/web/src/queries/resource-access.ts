import type { AudienceChange } from "@substrate/contracts/access/audience";
import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "./keys";
import { api } from "@/api/client";

export function useResourceAccess(organizationId: string, entityId: string) {
  const client = useQueryClient();
  const queryKey = queryKeys.resourceAccess(organizationId, entityId);
  const endpoint = api["resource-access"];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      readResult(endpoint.$get({ query: { organizationId, entityId } }, { init: { signal } })),
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: (change: AudienceChange) =>
      readResult(endpoint.$post({ json: { organizationId, entityId, ...change } })),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: queryKeys.project(organizationId, entityId) }),
      ]);
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
  return { query, mutation };
}
