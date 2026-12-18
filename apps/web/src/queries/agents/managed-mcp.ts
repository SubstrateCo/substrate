import type {
  CreateManagedConnection,
  UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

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
  const client = useQueryClient();
  const onSettled = () =>
    client.invalidateQueries({
      queryKey: queryKeys.managedMcpConnections(userId, organizationId),
      exact: true,
    });
  const create = useMutation({
    gcTime: 0,
    mutationFn: (input: CreateManagedConnection) => createManagedMcp(organizationId, input),
    onSettled,
  });
  const assign = useMutation({
    mutationFn: (input: { connectionId: string; agentId: string; enabled: boolean }) =>
      managedMcpConnection(input.connectionId).assign(input.agentId, input.enabled),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (id: string) => managedMcpConnection(id).remove(),
    onSettled,
  });
  const disconnect = useMutation({
    mutationFn: (id: string) => managedMcpConnection(id).disconnect(),
    onSettled,
  });
  const connect = useMutation({
    gcTime: 0,
    mutationFn: (id: string) => managedMcpConnection(id).connect(),
  });
  const rotate = useMutation({
    gcTime: 0,
    mutationFn: (input: { id: string; secret: string }) =>
      managedMcpConnection(input.id).rotate(input.secret),
    onSettled,
  });
  const tools = useMutation({
    mutationFn: (input: UpdateManagedConnectionTools & { connectionId: string }) =>
      managedMcpConnection(input.connectionId).tools({
        revision: input.revision,
        tools: input.tools,
        confirmExpansion: input.confirmExpansion,
      }),
    onSettled,
  });
  return { create, assign, remove, disconnect, connect, rotate, tools };
}
