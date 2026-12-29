import {
  marketplaceEndpointMatches,
  marketplaceTemplates,
  type MarketplaceConnectionCandidate,
} from "@substrate/contracts/agents/marketplace";
import type { McpConnectionView } from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { listManagedMcp, managedMcpConnection } from "@/api/agents/managed-mcp";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";

/** The adapter must list only connections visible in the current authenticated organization. */
export interface BlueprintManagedConnectionsPort {
  list(): Promise<ManagedConnection[]>;
  /** The server must recheck connection access and agent ownership. */
  assign(connectionId: string, agentId: string): Promise<void>;
}

export interface BlueprintConnectionCandidate extends MarketplaceConnectionCandidate {
  probeError?: string;
}

export function blueprintManagedConnections(
  organizationId: string,
): BlueprintManagedConnectionsPort {
  return {
    list: async () => (await listManagedMcp(organizationId)).connections,
    assign: async (connectionId, agentId) => {
      await managedMcpConnection(connectionId).assign(agentId, true);
    },
  };
}

function provider(endpoint: string) {
  return (
    marketplaceTemplates
      .flatMap((template) => template.requirements)
      .find((requirement) => marketplaceEndpointMatches(requirement, endpoint))?.providerId ?? ""
  );
}

export function managedBlueprintCandidate(
  connection: ManagedConnection,
): MarketplaceConnectionCandidate {
  return {
    id: connection.id,
    name: [connection.name, connection.googleAccount?.alias, connection.googleAccount?.email]
      .filter(Boolean)
      .join(" · "),
    tier: connection.tier,
    providerId: provider(connection.endpoint),
    endpoint: connection.endpoint,
    tools: connection.tools,
    ready: connection.connected,
    // Workspace visibility and personal ownership are enforced by the authenticated list/assign API.
    assignable: true,
  };
}

function desktopBlueprintIdentity(view: McpConnectionView): BlueprintConnectionCandidate {
  const connection = view.connection;
  const endpoint = connection.transport === "stdio" ? "" : connection.url;
  const secrets =
    connection.transport === "stdio" ? connection.secretEnvironment : connection.secretHeaders;
  const authenticated =
    (connection.auth.type === "none" || view.signIn === "signed-in") &&
    secrets.every((name) => view.storedSecrets.includes(name));
  return {
    id: connection.id,
    name: connection.name,
    tier: "desktop",
    providerId: provider(endpoint),
    endpoint,
    tools: [],
    ready: false,
    assignable: authenticated,
  };
}

export async function desktopBlueprintCandidate(
  view: McpConnectionView,
  mcp: Pick<McpConnectionsController, "test">,
): Promise<BlueprintConnectionCandidate> {
  const candidate = desktopBlueprintIdentity(view);
  const result =
    candidate.assignable && candidate.providerId ? await mcp.test(candidate.id) : undefined;
  return {
    ...candidate,
    tools: result?.status === "connected" ? result.tools.map((tool) => tool.name) : [],
    ready: result?.status === "connected",
  };
}

export async function listBlueprintConnections(
  managed: BlueprintManagedConnectionsPort,
  mcp?: Pick<McpConnectionsController, "list" | "test">,
): Promise<BlueprintConnectionCandidate[]> {
  const [remote, desktop] = await Promise.all([managed.list(), mcp?.list() ?? []]);
  const local = await Promise.all(
    desktop.map(async (view) => {
      try {
        return await desktopBlueprintCandidate(view, mcp!);
      } catch {
        // Probe errors may contain credentials, headers or provider response bodies.
        return {
          ...desktopBlueprintIdentity(view),
          probeError: "Couldn’t check tools. Open Connections, check sign-in and try again.",
        };
      }
    }),
  );
  return [...remote.map(managedBlueprintCandidate), ...local];
}
