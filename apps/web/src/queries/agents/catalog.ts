import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { listAgentDevices, listAgents } from "@/api/agents/requests";
import { queryKeys } from "@/queries/keys";

export type AgentDevice = Awaited<ReturnType<typeof listAgentDevices>>[number];
function distinguishDesktops(devices: AgentDevice[]) {
  const byName = Map.groupBy(devices, (device) => device.name);
  return devices.map((device) =>
    byName.get(device.name)!.length > 1
      ? { ...device, name: `${device.name} · ${device.id.slice(-6)}` }
      : device,
  );
}

export const agentDevicesOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.agentDevices(userId),
    queryFn: ({ signal }) => listAgentDevices(signal),
    select: distinguishDesktops,
    staleTime: 0,
    refetchInterval: 30_000,
    meta: { refreshError: "Couldn’t refresh desktops" },
  });

export const agentCatalogQueryOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.agents(userId),
    queryFn: ({ signal }) => listAgents(signal),
    meta: { refreshError: "Couldn’t refresh agents" },
  });

/**
 * The list for the owner's status line in a person card. Only the owner sees that line, so only
 * the owner loads the list, and only when it is not cached: one request, shared with the Agents
 * area, and no request on later hovers.
 */
export function ownAgentStatusQueryOptions(
  queryClient: QueryClient,
  { userId, isOwner }: { userId: string; isOwner: boolean },
) {
  const options = agentCatalogQueryOptions(userId);
  const cached = queryClient.getQueryData(options.queryKey) !== undefined;
  return { ...options, enabled: isOwner && !cached };
}

export const agentAvatarQueryOptions = (userId: string, agentId: string) =>
  queryOptions({
    ...agentCatalogQueryOptions(userId),
    select: (catalog) => catalog.agents.find((agent) => agent.id === agentId)?.avatar ?? null,
  });
