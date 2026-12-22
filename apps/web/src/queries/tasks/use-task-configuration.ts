import type { PublishProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getTaskConfiguration, publishTaskConfiguration } from "@/api/tasks/configuration";

export function useTaskConfiguration(organizationId: string, projectEntityId?: string) {
  return useQuery({
    queryKey: queryKeys.taskConfiguration(organizationId, projectEntityId ?? ""),
    queryFn: projectEntityId
      ? ({ signal }) => getTaskConfiguration(organizationId, projectEntityId, signal)
      : skipToken,
    meta: { refreshError: "Couldn’t refresh task configuration." },
  });
}

export function usePublishTaskConfiguration(organizationId: string, projectEntityId: string) {
  const client = useQueryClient();
  return useMutation({
    onMutate: () =>
      client.cancelQueries({
        queryKey: queryKeys.taskConfiguration(organizationId, projectEntityId),
        exact: true,
      }),
    mutationFn: (value: PublishProjectTaskConfiguration) =>
      publishTaskConfiguration(organizationId, projectEntityId, value),
    onSuccess: async (value) => {
      client.setQueryData(queryKeys.taskConfiguration(organizationId, projectEntityId), value);
      await Promise.all([
        client.invalidateQueries({
          queryKey: queryKeys.tasks(organizationId),
          predicate: (query) => query.queryKey[3] !== "configuration",
        }),
        client.invalidateQueries({ queryKey: queryKeys.tables(organizationId) }),
        client.invalidateQueries({ queryKey: [...queryKeys.crm(organizationId), "follow-ups"] }),
        client.invalidateQueries({ queryKey: [...queryKeys.contactRecords(organizationId), "follow-ups"] }),
        client.invalidateQueries({ queryKey: queryKeys.activity(organizationId, projectEntityId) }),
      ]);
    },
  });
}
