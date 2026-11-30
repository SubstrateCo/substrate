import { queryOptions, skipToken, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import {
  desktopMcpConnections,
  type McpConnectionSave,
  type McpConnectionsController,
} from "@/lib/desktop/agents/mcp-connections";

/** The desktop's connections, when this desktop is the agent's home. */
export const mcpConnectionsController = (organizationId: string, homedHere: boolean) =>
  homedHere ? desktopMcpConnections(organizationId) : undefined;

export const mcpConnectionsOptions = (
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.mcpConnections(userId, organizationId),
    queryFn: controller ? () => controller.list() : skipToken,
  });

/** Catalog logos don't change while the app runs. A failed download is tried on the next open. */
export const mcpCatalogLogosOptions = (
  userId: string,
  controller: McpConnectionsController | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.mcpCatalogLogos(userId),
    queryFn: controller ? () => controller.catalogLogos() : skipToken,
    staleTime: 5 * 60_000,
  });

/** Each open of the test dialog runs a new test. */
export const mcpConnectionTestOptions = (
  userId: string,
  organizationId: string,
  connectionId: string,
  controller: McpConnectionsController | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.mcpConnectionTest(userId, organizationId, connectionId),
    queryFn: controller ? () => controller.test(connectionId) : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

export function useMcpConnectionMutations(
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) {
  const client = useQueryClient();
  function requireController() {
    if (!controller) throw new Error("Open this agent on its home desktop to manage connections.");
    return controller;
  }
  // A change to one connection can change what every agent in the organization uses.
  const onSettled = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.mcpConnections(userId, organizationId) }),
      client.invalidateQueries({
        queryKey: [...queryKeys.localAgentConfigurations(userId), organizationId],
      }),
    ]);
  const save = useMutation({
    mutationFn: (input: McpConnectionSave) => requireController().save(input),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (id: string) => requireController().delete(id),
    onSettled,
  });
  const setAgent = useMutation({
    mutationFn: (input: { agentId: string; connectionId: string; enabled: boolean }) =>
      requireController().setAgent(input),
    onSettled,
  });
  const signIn = useMutation({
    mutationFn: (id: string) => requireController().signIn(id),
    onSettled,
  });
  const cancelSignIn = useMutation({
    mutationFn: (id: string) => requireController().cancelSignIn(id),
    onSettled,
  });
  const signOut = useMutation({
    mutationFn: (id: string) => requireController().signOut(id),
    onSettled,
  });
  return { save, remove, setAgent, signIn, cancelSignIn, signOut };
}
