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

export function useManagedMcpMutations(userId: string, organizationId: string) {
  const client = useQueryClient();
  const onSettled = () =>
    client.invalidateQueries({ queryKey: queryKeys.managedMcpConnections(userId, organizationId) });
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
    mutationFn: (id: string) => managedMcpConnection(id).connect(),
    onSettled,
  });
  const probe = useMutation({
    mutationFn: (id: string) => managedMcpConnection(id).probe(),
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
  return { create, assign, remove, disconnect, connect, probe, rotate, tools };
}
