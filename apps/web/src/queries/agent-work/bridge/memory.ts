import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { useSettlingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { localWorkEnabled } from "./local";
import { readDeviceMemory, updateDeviceMemory, deleteDeviceMemory } from "@/api/device/agent-work";

export const memoryOptions = (
  userId: string,
  organizationId: string,
  agentId: string,
  deviceId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId, deviceId),
    queryFn: () => readDeviceMemory(organizationId, agentId, deviceId),
    enabled: localWorkEnabled(userId, organizationId, deviceId, agentId),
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
  const invalidate = (client: QueryClient) =>
    invalidateMemory(client, userId, organizationId, agentId);
  return {
    update: useSettlingMutation(
      ({ id, text }: { id: string; text: string }) =>
        updateDeviceMemory(organizationId, agentId, id, text),
      invalidate,
    ),
    remove: useSettlingMutation(
      (id: string) => deleteDeviceMemory(organizationId, agentId, id),
      invalidate,
    ),
  };
}
