import { queryOptions } from "@tanstack/react-query";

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
