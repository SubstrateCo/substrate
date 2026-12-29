import type { AgentWorkChange } from "@substrate/contracts/agent-work/desktop";

import { hashKey, partialMatchKey, useQueryClient, type QueryKey } from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../../keys";
import { agentWorkBridge } from "@/lib/desktop/bridges";
import { useDeviceRuntime } from "@/queries/device/hooks";

export function bridgeChangeTargets(
  userId: string,
  organizationId: string,
  change: AgentWorkChange,
  deviceId?: string,
): QueryKey[] {
  if (!change.turnId && !change.userAgentId)
    return [queryKeys.agentWorkLocal(userId, organizationId, deviceId)];
  const keys: QueryKey[] = [];
  if (change.userAgentId)
    keys.push(
      queryKeys.agentWorkHomed(userId, organizationId, deviceId),
      queryKeys.agentWorkMemory(userId, organizationId, change.userAgentId, deviceId),
    );
  if (change.turnId)
    keys.push(queryKeys.agentWorkTurnEvents(userId, organizationId, change.turnId, deviceId));
  if (change.userAgentId && change.turnId)
    keys.push(queryKeys.agentWorkTurnRuns(userId, organizationId, change.turnId, deviceId));
  return keys;
}

function startsWith(key: QueryKey, prefix: QueryKey) {
  return prefix.length < key.length && partialMatchKey(key, prefix);
}

export function createBridgeChangeBatcher(
  userId: string,
  organizationId: string,
  invalidate: (queryKey: QueryKey) => void,
  deviceId?: string,
) {
  const pending = new Map<string, QueryKey>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    timer = undefined;
    const keys = [...pending.values()];
    pending.clear();
    for (const key of keys) if (!keys.some((other) => startsWith(key, other))) invalidate(key);
  }
  return {
    receive(change: AgentWorkChange) {
      for (const key of bridgeChangeTargets(userId, organizationId, change, deviceId))
        pending.set(hashKey(key), key);
      timer ??= setTimeout(flush, 50);
    },
    dispose() {
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
    },
  };
}

export function useAgentWorkBridgeSync(userId: string, organizationId?: string | null) {
  const client = useQueryClient();
  const { localDeviceId } = useDeviceRuntime();
  useEffect(() => {
    const bridge = agentWorkBridge();
    if (!bridge || !organizationId) return;
    const batcher = createBridgeChangeBatcher(
      userId,
      organizationId,
      (queryKey) => {
        void client.invalidateQueries({ queryKey });
      },
      localDeviceId ?? "legacy-desktop",
    );
    const unsubscribe = bridge.onChange((change) => batcher.receive(change));
    return () => {
      unsubscribe();
      batcher.dispose();
    };
  }, [client, userId, organizationId, localDeviceId]);
}
