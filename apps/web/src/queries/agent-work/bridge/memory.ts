import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { agentWorkBridge } from "./bridge";
import { localWorkEnabled } from "./local";

export const memoryOptions = (userId: string, organizationId: string, agentId: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId),
    queryFn: () => agentWorkBridge().memory.list(agentId),
    enabled: localWorkEnabled(userId),
    retry: false,
    meta: { refreshError: "Couldn’t refresh memory" },
  });

export function invalidateMemory(
  client: QueryClient,
  userId: string,
  organizationId: string,
  agentId: string,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId) },
  ]);
}

export function useMemoryActions(userId: string, organizationId: string, agentId: string) {
  const client = useQueryClient();
  const onSettled = () => invalidateMemory(client, userId, organizationId, agentId);
  return {
    update: useMutation({
      mutationFn: ({ id, text }: { id: string; text: string }) =>
        agentWorkBridge().memory.update(id, text),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) => agentWorkBridge().memory.remove(id),
      onSettled,
    }),
  };
}
