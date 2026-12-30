import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useEffect, useEffectEvent } from "react";

import type { LimitsSource } from "./usage-limits";
import { limitsGroups, type LocalLimits } from "./usage-limits-data";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge, withHarnessSession } from "@/lib/desktop/bridges";
import { homedAgentsOptions } from "@/queries/agent-work/bridge/local";
import { queryKeys } from "@/queries/keys";

export function useUsageLimits(agents: AgentConfiguration[], server: LimitsSource, open: boolean) {
  const { userId, organizationId } = useWorkspaceScope();
  const refreshServer = useEffectEvent(server.onRefresh);
  useEffect(() => {
    if (open) refreshServer();
  }, [open]);
  const options = homedAgentsOptions(userId, organizationId);
  const enabled = open && !!harnessBridge() && !!options.enabled;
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
      queryKey: queryKeys.harnessQuota(userId, organizationId, harness),
      staleTime: 60_000,
      gcTime: 30 * 60_000,
      retry: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const result = await withHarnessSession(organizationId, (bridge) => {
          signal.throwIfAborted();
          return bridge.readQuota({ harness });
        });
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
    if (read.data) limits.set(harnesses[index]!, { ...read.data, refreshFailed: read.isError });
    else if (read.isError) limits.set(harnesses[index]!, { quota: null });
  }
  const groups = open ? limitsGroups(agents, statuses ?? [], local, limits) : [];
  return {
    ...server,
    groups,
    refreshing:
      server.refreshing || (enabled && home.isFetching) || reads.some((q) => q.isFetching),
    loadingHarnesses: new Set(
      groups
        .map((group) => group.harness)
        .filter(
          (harness) =>
            reads[harnesses.indexOf(harness)]?.isFetching ||
            (enabled && home.isFetching) ||
            (server.refreshing && !limits.get(harness)?.quota),
        ),
    ),
    onRefresh: () => {
      server.onRefresh();
      if (enabled && home.isError) void home.refetch();
      for (const read of reads) void read.refetch({ cancelRefetch: false });
    },
  };
}
