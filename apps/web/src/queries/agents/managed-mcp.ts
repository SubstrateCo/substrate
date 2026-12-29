import type {
  CreateManagedConnection,
  UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";
import type { GoogleConsent } from "@substrate/contracts/mcp-connections/google";

import { queryOptions, useMutation } from "@tanstack/react-query";

import { useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { createManagedMcp, listManagedMcp, managedMcpConnection } from "@/api/agents/managed-mcp";

export const managedMcpOptions = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.managedMcpConnections(userId, organizationId),
    queryFn: ({ signal }) => listManagedMcp(organizationId, signal),
    meta: { refreshError: "Couldn't refresh remote connections." },
  });

export const managedMcpProbeOptions = (
  userId: string,
  organizationId: string,
  connectionId: string,
) =>
  queryOptions({
    queryKey: [...queryKeys.managedMcpConnections(userId, organizationId), "tools", connectionId],
    queryFn: () => managedMcpConnection(connectionId).probe(),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

export function useManagedMcpMutations(userId: string, organizationId: string) {
  const targets = [
    { queryKey: queryKeys.managedMcpConnections(userId, organizationId), exact: true },
  ];
  return {
    create: useSettlingMutation(
      (input: CreateManagedConnection) => createManagedMcp(organizationId, input),
      targets,
      { gcTime: 0 },
    ),
    assign: useSettlingMutation(
      (input: { connectionId: string; agentId: string; enabled: boolean }) =>
        managedMcpConnection(input.connectionId).assign(input.agentId, input.enabled),
      targets,
      { errorMessage: "Couldn't change this connection. Try again." },
    ),
    remove: useSettlingMutation((id: string) => managedMcpConnection(id).remove(), targets),
    disconnect: useSettlingMutation((id: string) => managedMcpConnection(id).disconnect(), targets),
    connect: useMutation({
      gcTime: 0,
      mutationFn: (id: string) => managedMcpConnection(id).connect(),
    }),
    google: useMutation({
      gcTime: 0,
      mutationFn: ({ id, consent }: { id: string; consent: GoogleConsent }) =>
        managedMcpConnection(id).google(consent),
    }),
    rotate: useSettlingMutation(
      (input: { id: string; secret: string }) =>
        managedMcpConnection(input.id).rotate(input.secret),
      targets,
      { gcTime: 0 },
    ),
    tools: useSettlingMutation(
      (input: UpdateManagedConnectionTools & { connectionId: string }) =>
        managedMcpConnection(input.connectionId).tools({
          revision: input.revision,
          tools: input.tools,
          confirmExpansion: input.confirmExpansion,
        }),
      targets,
    ),
  };
}
