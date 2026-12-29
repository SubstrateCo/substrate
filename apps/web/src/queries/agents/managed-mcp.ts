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

const managedTargets = (userId: string, organizationId: string) => [
  { queryKey: queryKeys.managedMcpConnections(userId, organizationId), exact: true },
];

export function useManagedMcpAssignment(userId: string, organizationId: string) {
  return useSettlingMutation(
    (input: { connectionId: string; agentId: string; enabled: boolean }) =>
      managedMcpConnection(input.connectionId).assign(input.agentId, input.enabled),
    managedTargets(userId, organizationId),
    { errorMessage: "Couldn't change this connection. Try again." },
  );
}

function useCreateManagedMcp(userId: string, organizationId: string) {
  return useSettlingMutation(
    (input: CreateManagedConnection) => createManagedMcp(organizationId, input),
    managedTargets(userId, organizationId),
    { gcTime: 0 },
  );
}

export function useGoogleMcpSetup(userId: string, organizationId: string) {
  return {
    create: useCreateManagedMcp(userId, organizationId),
    google: useMutation({
      gcTime: 0,
      mutationFn: ({ id, consent }: { id: string; consent: GoogleConsent }) =>
        managedMcpConnection(id).google(consent),
    }),
  };
}

export function useManagedMcpSetup(userId: string, organizationId: string) {
  return {
    create: useCreateManagedMcp(userId, organizationId),
    connect: useMutation({
      gcTime: 0,
      mutationFn: (id: string) => managedMcpConnection(id).connect(),
    }),
    tools: useSettlingMutation(
      (input: UpdateManagedConnectionTools & { connectionId: string }) =>
        managedMcpConnection(input.connectionId).tools({
          revision: input.revision,
          tools: input.tools,
          confirmExpansion: input.confirmExpansion,
        }),
      managedTargets(userId, organizationId),
    ),
  };
}

export function useManagedMcpMutations(userId: string, organizationId: string) {
  const targets = managedTargets(userId, organizationId);
  return {
    remove: useSettlingMutation((id: string) => managedMcpConnection(id).remove(), targets),
    disconnect: useSettlingMutation((id: string) => managedMcpConnection(id).disconnect(), targets),
    rotate: useSettlingMutation(
      (input: { id: string; secret: string }) =>
        managedMcpConnection(input.id).rotate(input.secret),
      targets,
      { gcTime: 0 },
    ),
  };
}
