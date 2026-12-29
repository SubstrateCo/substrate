import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { matchesDeviceQuery } from "./keys";
import { deviceKeyScope, requireDevice } from "@/api/device/runtime";

export const deviceWorkspacesOptions = (
  userId: string,
  organizationId: string,
  deviceId: string,
  path?: string,
) =>
  queryOptions({
    queryKey: [
      "workspace-directories",
      ...deviceKeyScope(userId, organizationId, deviceId),
      path ?? null,
    ],
    retry: false,
    queryFn: ({ signal }) => {
      const target = requireDevice(organizationId, deviceId);
      if (target.kind !== "device") throw new Error("Choose a folder in the desktop app.");
      return target.connection.client.browseWorkspaces({ organizationId, path }, signal);
    },
  });

export function useSetDeviceWorkspace(organizationId: string, deviceId: string, agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (path: string) => {
      const target = requireDevice(organizationId, deviceId);
      if (target.kind !== "device") throw new Error("Choose a folder in the desktop app.");
      await target.connection.client.setWorkspace({ organizationId, agentId, path });
      await client.invalidateQueries({
        predicate: ({ queryKey }) =>
          matchesDeviceQuery(queryKey, target.connection.target, organizationId) &&
          queryKey.includes(agentId),
      });
    },
  });
}
