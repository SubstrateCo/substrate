import type { DeviceEvent } from "@substrate/contracts/device-api";

import { partialMatchKey, type QueryKey, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { matchesDeviceQuery } from "./keys";
import type { DeviceConnectionScope } from "@/api/device/runtime";

/** An initial snapshot cannot swallow a newer device hint while its first read is in flight. */
export function invalidateDeviceEventQueries(
  client: QueryClient,
  matches: (key: QueryKey) => boolean,
) {
  const initial = client
    .getQueryCache()
    .findAll({ predicate: ({ queryKey }) => matches(queryKey) })
    .filter((query) => query.state.fetchStatus === "fetching" && query.state.data === undefined);
  void client.invalidateQueries({ predicate: ({ queryKey }) => matches(queryKey) });
  for (const query of initial) {
    void query.promise
      ?.catch(() => {})
      .then(() => {
        if (client.getQueryCache().get(query.queryHash) === query)
          return client.invalidateQueries({ queryKey: query.queryKey, exact: true });
      });
  }
}

export function matchesDeviceEventQuery(
  queryKey: QueryKey,
  scope: DeviceConnectionScope,
  event: DeviceEvent,
) {
  if (!matchesDeviceQuery(queryKey, scope, event.organizationId)) return false;
  const { userId, deviceId } = scope;
  const organizationId = event.organizationId;
  const matches = (prefix: QueryKey) => partialMatchKey(queryKey, prefix);
  switch (event.type) {
    case "agent-work": {
      const kind = event.kind;
      const all = kind === undefined || kind === "all";
      const local = queryKeys.agentWorkLocal(userId, organizationId, deviceId);
      return (
        ((all || kind === "homed") &&
          matches(queryKeys.agentWorkHomed(userId, organizationId, deviceId))) ||
        ((all || kind === "usage") && matches([...local, "usage"])) ||
        ((all || kind === "memory") &&
          matches(
            event.agentId
              ? queryKeys.agentWorkMemory(userId, organizationId, event.agentId, deviceId)
              : [...local, "memory"],
          )) ||
        ((all || kind === "transcript") &&
          (event.turnId
            ? matches(
                queryKeys.agentWorkTurnEvents(userId, organizationId, event.turnId, deviceId),
              ) ||
              matches(queryKeys.agentWorkTurnRuns(userId, organizationId, event.turnId, deviceId))
            : matches([...local, "turn"]) || matches([...local, "turn-runs"])))
      );
    }
    case "resync":
      return true;
    case "transcript":
      return matches(queryKeys.agentWorkTurnEvents(userId, organizationId, event.turnId, deviceId));
    case "run":
      return (
        matches(queryKeys.agentWorkTurnRuns(userId, organizationId, event.run.turnId, deviceId)) ||
        matches(queryKeys.agentWorkHomed(userId, organizationId, deviceId))
      );
    case "memory":
      return (
        matches(queryKeys.agentWorkMemory(userId, organizationId, event.agentId, deviceId)) ||
        matches(queryKeys.agentWorkHomed(userId, organizationId, deviceId))
      );
    case "skills":
      return matches([
        ...queryKeys.localAgentConfigurations(userId),
        organizationId,
        event.agentId,
      ]);
    case "harness":
      return (
        matches(queryKeys.harnessStatus(userId, organizationId, deviceId)) ||
        matches(queryKeys.harnessQuota(userId, organizationId, event.harness, deviceId)) ||
        matches(
          queryKeys
            .harnessModels(userId, organizationId, event.harness, undefined, deviceId)
            .slice(0, -1),
        )
      );
    case "mcp":
      return (
        matches(queryKeys.mcpConnections(userId, organizationId, deviceId)) ||
        matches([...queryKeys.localAgentConfigurations(userId), organizationId]) ||
        matches(queryKeys.allMcpConnectionTests(userId))
      );
  }
}

/** Preserve the native hint budget: one union of relevant keys per 50ms, with the final hint retained. */
export function createDeviceEventBatcher(
  scope: DeviceConnectionScope,
  invalidate: (matches: (queryKey: QueryKey) => boolean) => void,
) {
  const pending = new Map<string, DeviceEvent>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const events = [...pending.values()];
    pending.clear();
    if (events.length)
      invalidate((queryKey) =>
        events.some((event) => matchesDeviceEventQuery(queryKey, scope, event)),
      );
  }
  return {
    receive(event: DeviceEvent) {
      let turnId = "";
      if (event.type === "run") turnId = event.run.turnId;
      else if ("turnId" in event) turnId = event.turnId ?? "";
      const key = [
        event.organizationId,
        event.type,
        "agentId" in event ? event.agentId : "",
        turnId,
        "harness" in event ? event.harness : "",
        "kind" in event ? event.kind : "",
      ].join(":");
      pending.set(key, event);
      timer ??= setTimeout(flush, 50);
    },
    flush,
    dispose() {
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
    },
  };
}
