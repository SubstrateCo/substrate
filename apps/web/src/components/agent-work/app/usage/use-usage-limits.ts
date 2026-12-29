import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useMemo } from "react";

import type { LimitsSource } from "./usage-limits";
import { limitsGroups, type DeviceLimitsMap, type LocalLimits } from "./usage-limits-data";
import { withDeviceHarness } from "@/api/device/harness";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { homedAgentsOptions } from "@/queries/agent-work/bridge/local";
import { useHarnessTarget } from "@/queries/device/harness";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { queryKeys } from "@/queries/keys";

export function useUsageLimits(agents: AgentConfiguration[], server: LimitsSource, open: boolean) {
  const { userId, organizationId } = useWorkspaceScope();
  const runtime = useDeviceRuntime();
  const target = useHarnessTarget(organizationId);
  const refreshServer = useEffectEvent(server.onRefresh);
  useEffect(() => {
    if (open) refreshServer();
  }, [open]);

  const onlineDevices = useMemo(
    () =>
      runtime.devices.filter(
        (device) =>
          !device.revokedAt && device.online && device.organizationIds.includes(organizationId),
      ),
    [organizationId, runtime.devices],
  );
  const multiDevice = onlineDevices.length > 1;
  const statuses = server.statuses.data;

  // Single-device path (preserves exact #805 local read & fallback semantics).
  const singleHomeOptions = homedAgentsOptions(userId, organizationId, target.deviceId);
  const singleEnabled = open && !multiDevice && target.available && !!singleHomeOptions.enabled;
  const singleHome = useQuery({ ...singleHomeOptions, enabled: singleEnabled });

  // Multi-device path: query homed agents on every online device.
  const deviceHomeQueries = useQueries({
    queries: (open && multiDevice ? onlineDevices : []).map((device) =>
      homedAgentsOptions(userId, organizationId, device.deviceId),
    ),
  });

  const localAgents = new Set<string>();
  if (singleEnabled && singleHome.isSuccess && (statuses || server.statuses.status === "error")) {
    for (const agent of singleHome.data) localAgents.add(agent.userAgentId);
  }

  const reportedHarness = new Map(statuses?.map((status) => [status.userAgentId, status.harness]));
  const quotaTargets: Array<{ deviceId: string | undefined; harness: HarnessKind }> = [];
  if (multiDevice && open) {
    const seen = new Set<string>();
    for (const [index, device] of onlineDevices.entries()) {
      const home = deviceHomeQueries[index];
      const homedIds = new Set(home?.data?.map((entry) => entry.userAgentId) ?? []);
      for (const agent of agents) {
        const harness = reportedHarness.get(agent.id) ?? agent.harness;
        const onDevice =
          homedIds.has(agent.id) ||
          statuses?.some(
            (status) => status.userAgentId === agent.id && status.device?.id === device.deviceId,
          );
        if (!onDevice) continue;
        const key = `${device.deviceId}:${harness}`;
        if (!seen.has(key)) {
          seen.add(key);
          quotaTargets.push({ deviceId: device.deviceId, harness });
        }
      }
    }
  } else if (localAgents.size) {
    const providers = new Set<HarnessKind>();
    for (const agent of agents) {
      if (localAgents.has(agent.id)) providers.add(reportedHarness.get(agent.id) ?? agent.harness);
    }
    for (const harness of providers) quotaTargets.push({ deviceId: target.deviceId, harness });
  }

  const reads = useQueries({
    queries: quotaTargets.map(({ deviceId, harness }) => ({
      queryKey: queryKeys.harnessQuota(userId, organizationId, harness, deviceId),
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
          deviceId,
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

  const localLimits = new Map<HarnessKind, LocalLimits>();
  const deviceLimits = new Map<string, Map<HarnessKind, LocalLimits>>();
  for (const [index, read] of reads.entries()) {
    const entry = quotaTargets[index]!;
    let value: LocalLimits | undefined;
    if (read.isError) value = { quota: null };
    else if (read.isSuccess && (!read.isFetching || read.isFetchedAfterMount)) value = read.data;
    if (!value) continue;
    if (multiDevice && entry.deviceId) {
      let byHarness = deviceLimits.get(entry.deviceId);
      if (!byHarness) {
        byHarness = new Map<HarnessKind, LocalLimits>();
        deviceLimits.set(entry.deviceId, byHarness);
      }
      byHarness.set(entry.harness, value);
    } else {
      localLimits.set(entry.harness, value);
    }
  }

  const typedDeviceLimits: DeviceLimitsMap = deviceLimits;

  return {
    ...server,
    localAgents,
    localLimits,
    deviceLimits: typedDeviceLimits,
    groups: open
      ? limitsGroups(agents, statuses ?? [], localAgents, localLimits, {}, typedDeviceLimits)
      : [],
    refreshing:
      server.refreshing ||
      (singleEnabled && singleHome.isFetching) ||
      deviceHomeQueries.some((q) => q.isFetching) ||
      reads.some((q) => q.isFetching),
    onRefresh: () => {
      server.onRefresh();
      if (singleEnabled && singleHome.isError) void singleHome.refetch();
      for (const q of deviceHomeQueries) if (q.isError) void q.refetch();
      for (const read of reads) void read.refetch({ cancelRefetch: false });
    },
  };
}
