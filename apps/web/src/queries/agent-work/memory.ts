import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { agentWorkBridge } from "./bridge";
import { localWorkEnabled } from "./local";

export const memoryOptions = (userId: string, organizationId: string, agentId: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId),
    queryFn: () => agentWorkBridge().memory.list(agentId),
    enabled: localWorkEnabled(userId),
    retry: false,
  });

export function useMemoryActions(userId: string, organizationId: string, agentId: string) {
  const client = useQueryClient();
  const onSettled = () =>
    client.invalidateQueries({
      queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId),
    });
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
