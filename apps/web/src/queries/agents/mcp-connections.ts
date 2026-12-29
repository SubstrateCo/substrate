import { queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";

import { matchesDeviceQuery } from "../device/keys";
import { useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { invalidateTargets } from "../targets";
import { resolveDevice, getDeviceRuntime, deviceKeyScope } from "@/api/device/runtime";
import {
  desktopMcpConnections,
  type McpConnectionSave,
  type McpConnectionsController,
} from "@/lib/desktop/agents/mcp-connections";

/** The desktop's connections, when this desktop is the agent's home. */
export const mcpConnectionsController = (
  organizationId: string,
  homedHere: boolean,
  agentId?: string,
) =>
  homedHere || resolveDevice(organizationId, undefined, agentId).kind === "device"
    ? desktopMcpConnections(organizationId, agentId)
    : undefined;

export const mcpConnectionsOptions = (
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) =>
  queryOptions({
    queryKey: queryKeys.mcpConnections(userId, organizationId, controller?.deviceId),
    queryFn: controller ? () => controller.list() : skipToken,
  });

/** Catalog logos don't change while the app runs. A failed download is tried on the next open. */
export const mcpCatalogLogosOptions = (
  userId: string,
  controller: McpConnectionsController | undefined,
) =>
  queryOptions({
    queryKey: [
      ...queryKeys.mcpCatalogLogos(userId),
      ...deviceKeyScope(userId, getDeviceRuntime().organizationId, controller?.deviceId),
    ],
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
    queryKey: queryKeys.mcpConnectionTest(
      userId,
      organizationId,
      connectionId,
      controller?.deviceId,
    ),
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
  deviceId?: string,
) {
  if (deviceId)
    return client.invalidateQueries({
      predicate: ({ queryKey }) =>
        matchesDeviceQuery(
          queryKey,
          { platformOrigin: deviceKeyScope(userId, organizationId, deviceId)[1], userId, deviceId },
          organizationId,
        ) &&
        (queryKey.includes("mcp-connections") || queryKey.includes("local-agent-configuration")),
    });
  return invalidateTargets(client, [
    { queryKey: queryKeys.mcpConnections(userId, organizationId) },
    { queryKey: [...queryKeys.localAgentConfigurations(userId), organizationId] },
  ]);
}

function requireController(controller: McpConnectionsController | undefined) {
  if (!controller) throw new Error("Open this agent on its home desktop to manage connections.");
  return controller;
}

export function useMcpAssignment(
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) {
  return useSettlingMutation(
    (input: Parameters<McpConnectionsController["setAgent"]>[0]) =>
      requireController(controller).setAgent(input),
    (client) => invalidateMcpConnections(client, userId, organizationId),
    { errorMessage: "Couldn't change this connection. Try again." },
  );
}

export function useMcpSignIn(
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) {
  const invalidate = (client: QueryClient) =>
    invalidateMcpConnections(client, userId, organizationId);
  return {
    signIn: useSettlingMutation(
      (id: string) => requireController(controller).signIn(id),
      invalidate,
    ),
    cancelSignIn: useSettlingMutation(
      (id: string) => requireController(controller).cancelSignIn(id),
      invalidate,
    ),
  };
}

export function useMcpConnectionMutations(
  userId: string,
  organizationId: string,
  controller: McpConnectionsController | undefined,
) {
  const invalidate = (client: QueryClient) =>
    invalidateMcpConnections(client, userId, organizationId, controller?.deviceId);
  return {
    ...useMcpSignIn(userId, organizationId, controller),
    save: useSettlingMutation(
      (input: McpConnectionSave) => requireController(controller).save(input),
      invalidate,
    ),
    remove: useSettlingMutation(
      (id: string) => requireController(controller).delete(id),
      invalidate,
    ),
    signOut: useSettlingMutation(
      (id: string) => requireController(controller).signOut(id),
      invalidate,
    ),
  };
}
