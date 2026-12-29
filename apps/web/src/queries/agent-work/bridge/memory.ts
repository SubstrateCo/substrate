import { queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";

import { useSettlingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { localWorkEnabled } from "./local";
import { readDeviceMemory, updateDeviceMemory, deleteDeviceMemory } from "@/api/device/agent-work";
import { targetDeviceId } from "@/api/device/runtime";

export const memoryOptions = (
  userId: string,
  organizationId: string,
  agentId: string,
  deviceId?: string,
) => {
  const target = targetDeviceId(organizationId, deviceId, agentId);
  return queryOptions({
    queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId, target),
    queryFn: target ? () => readDeviceMemory(organizationId, agentId, target) : skipToken,
    enabled: !!target && localWorkEnabled(userId, organizationId, target),
    retry: false,
    meta: { refreshError: "Couldn’t refresh memory" },
  });
};

export function invalidateMemory(
  client: QueryClient,
  userId: string,
  organizationId: string,
  agentId: string,
  deviceId?: string,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.agentWorkMemory(userId, organizationId, agentId, deviceId) },
  ]);
}

export function useMemoryActions(
  userId: string,
  organizationId: string,
  agentId: string,
  deviceId?: string,
) {
  const target = targetDeviceId(organizationId, deviceId, agentId);
  const requireTarget = () => {
    if (!target) throw new Error("The memory device is unavailable.");
    return target;
  };
  const invalidate = (client: QueryClient) =>
    target ? invalidateMemory(client, userId, organizationId, agentId, target) : undefined;

  return {
    update: useSettlingMutation(
      ({ id, text }: { id: string; text: string }) =>
        updateDeviceMemory(organizationId, agentId, id, text, requireTarget()),
      invalidate,
    ),
    remove: useSettlingMutation(
      (id: string) => deleteDeviceMemory(organizationId, agentId, id, requireTarget()),
      invalidate,
    ),
  };
}
