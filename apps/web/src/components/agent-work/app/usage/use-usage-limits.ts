import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useEffect, useEffectEvent } from "react";

import type { LimitsSource } from "./usage-limits";
import { limitsGroups, type LocalLimits } from "./usage-limits-data";
import { withDeviceHarness } from "@/api/device/harness";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { homedAgentsOptions } from "@/queries/agent-work/bridge/local";
import { useHarnessTarget } from "@/queries/device/harness";
import { queryKeys } from "@/queries/keys";

export function useUsageLimits(agents: AgentConfiguration[], server: LimitsSource, open: boolean) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useHarnessTarget(organizationId);
  const refreshServer = useEffectEvent(server.onRefresh);
  useEffect(() => {
    if (open) refreshServer();
  }, [open]);
  const options = homedAgentsOptions(userId, organizationId, target.deviceId);
  const enabled = open && target.available && !!options.enabled;
  const home = useQuery({ ...options, enabled });
  const local = new Set<string>();
  const statuses = server.statuses.data;
  if (enabled && home.isSuccess && (statuses || server.statuses.status === "error")) {
    for (const agent of home.data) local.add(agent.userAgentId);
  }
  const providers = new Set<HarnessKind>();
  if (local.size) {
    const reported = new Map(statuses?.map((status) => [status.userAgentId, status.harness]));
    for (const agent of agents) {
      if (local.has(agent.id)) providers.add(reported.get(agent.id) ?? agent.harness);
    }
  }
  const harnesses = [...providers];
  const reads = useQueries({
    queries: harnesses.map((harness) => ({
      queryKey: queryKeys.harnessQuota(userId, organizationId, harness, target.deviceId),
      staleTime: Infinity,
      gcTime: 0,
      retry: false,
      refetchOnMount: "always" as const,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const result = await withDeviceHarness(
          organizationId,
          (bridge) => {
            signal.throwIfAborted();
            return bridge.readQuota({ harness });
          },
          target.deviceId,
        );
        signal.throwIfAborted();
        return {
          accounts: result?.accounts,
          quota: result?.pools.length
            ? { pools: result.pools, receivedAt: new Date().toISOString() }
            : null,
        };
      },
    })),
  });
  const limits = new Map<HarnessKind, LocalLimits>();
  for (const [index, read] of reads.entries()) {
    if (read.isError) limits.set(harnesses[index]!, { quota: null });
    else if (read.isSuccess && (!read.isFetching || read.isFetchedAfterMount))
      limits.set(harnesses[index]!, read.data);
  }
  return {
    ...server,
    groups: open ? limitsGroups(agents, statuses ?? [], local, limits) : [],
    refreshing:
      server.refreshing || (enabled && home.isFetching) || reads.some((q) => q.isFetching),
    onRefresh: () => {
      server.onRefresh();
      if (enabled && home.isError) void home.refetch();
      for (const read of reads) void read.refetch({ cancelRefetch: false });
    },
  };
}
