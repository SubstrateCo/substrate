import { queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";

import { useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { invalidateTargets } from "../targets";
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
  });

/** A change to one connection can change what every agent in the organization uses. */
export function invalidateMcpConnections(
  client: QueryClient,
  userId: string,
  organizationId: string,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.mcpConnections(userId, organizationId) },
    { queryKey: [...queryKeys.localAgentConfigurations(userId), organizationId] },
  ]);
}

export function useMcpConnectionMutations(
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) {
  function requireController() {
    if (!controller) throw new Error("Open this agent on its home desktop to manage connections.");
    return controller;
  }
  const invalidate = (client: QueryClient) =>
    invalidateMcpConnections(client, userId, organizationId);
  return {
    save: useSettlingMutation(
      (input: McpConnectionSave) => requireController().save(input),
      invalidate,
    ),
    remove: useSettlingMutation((id: string) => requireController().delete(id), invalidate),
    setAgent: useSettlingMutation(
      (input: { agentId: string; connectionId: string; enabled: boolean }) =>
        requireController().setAgent(input),
      invalidate,
      { errorMessage: "Couldn't change this connection. Try again." },
    ),
    signIn: useSettlingMutation((id: string) => requireController().signIn(id), invalidate),
    cancelSignIn: useSettlingMutation(
      (id: string) => requireController().cancelSignIn(id),
      invalidate,
    ),
    signOut: useSettlingMutation((id: string) => requireController().signOut(id), invalidate),
  };
}
