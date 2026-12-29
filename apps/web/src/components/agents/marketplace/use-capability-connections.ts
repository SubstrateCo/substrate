import {
  marketplaceConnectionMatches,
  recommendMarketplaceConnection,
  type MarketplaceRequirement,
} from "@substrate/contracts/agents/marketplace";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { blueprintManagedConnections } from "@/lib/agents/blueprint-connections";
import type { BlueprintRequirementSelection } from "@/lib/agents/install-blueprint";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { managedMcpOptions, useManagedMcpAssignment } from "@/queries/agents/managed-mcp";
import { marketplaceConnectionsOptions } from "@/queries/agents/marketplace";
import { mcpConnectionsOptions, useMcpAssignment } from "@/queries/agents/mcp-connections";

export const connectionOptionValue = (candidate: { tier: string; id: string }) =>
  `${candidate.tier === "desktop" ? "desktop" : "managed"}:${candidate.id}`;

export function useCapabilityConnections(
  userId: string,
  organizationId: string,
  requirements: MarketplaceRequirement[],
) {
  const enabled = requirements.length > 0;
  const controller = desktopMcpConnections(organizationId);
  const managedAssignment = useManagedMcpAssignment(userId, organizationId);
  const desktopAssignment = useMcpAssignment(userId, organizationId, controller);
  const managedPort = blueprintManagedConnections(organizationId, async (connectionId, agentId) => {
    await managedAssignment.mutateAsync({ connectionId, agentId, enabled: true });
  });
  const managed = useQuery({ ...managedMcpOptions(userId, organizationId), enabled });
  const desktop = useQuery({
    ...mcpConnectionsOptions(userId, organizationId, controller),
    enabled: enabled && !!controller,
  });
  const sourcesReady = !!managed.data && (!controller || !!desktop.data);
  const candidates = useQuery({
    ...marketplaceConnectionsOptions(
      userId,
      organizationId,
      managed.dataUpdatedAt,
      desktop.dataUpdatedAt,
      { ...managedPort, list: async () => managed.data?.connections ?? [] },
      controller ? { ...controller, list: async () => desktop.data ?? [] } : undefined,
    ),
    enabled: enabled && sourcesReady,
  });
  const [overrides, setOverrides] = useState<Partial<Record<string, string>>>({});
  const views = candidates.data ?? [];

  const choices = Object.fromEntries(
    requirements.map((requirement) => {
      const override = overrides[requirement.id];
      if (override !== undefined) return [requirement.id, override];
      if (!candidates.data) return [requirement.id, ""];
      const suggested = recommendMarketplaceConnection(requirement, candidates.data);
      if (suggested) return [requirement.id, connectionOptionValue(suggested)];
      return [requirement.id, requirement.optional ? "skip" : ""];
    }),
  );

  const selections = Object.fromEntries(
    requirements.flatMap((requirement): [string, BlueprintRequirementSelection][] => {
      const value = choices[requirement.id];
      if (value === "skip" || value === "local") return [[requirement.id, { kind: value }]];
      if (!value) return [];
      const [kind, ...id] = value.split(":");
      return kind === "desktop" || kind === "managed"
        ? [[requirement.id, { kind, connectionId: id.join(":") }]]
        : [];
    }),
  );

  const ready =
    !enabled ||
    (sourcesReady &&
      !!candidates.data &&
      requirements.every((requirement) => {
        const value = choices[requirement.id];
        if (value === "skip") return requirement.optional;
        if (value === "local") return !!requirement.localOption;
        return views.some(
          (candidate) =>
            connectionOptionValue(candidate) === value &&
            marketplaceConnectionMatches(requirement, candidate),
        );
      }));

  return {
    choices,
    select: (requirementId: string, value: string) =>
      setOverrides((current) => ({ ...current, [requirementId]: value })),
    selections,
    views,
    ready,
    loading: enabled && (!sourcesReady || candidates.isPending),
    error: managed.error ?? desktop.error ?? candidates.error,
    managedPort,
    desktopPort: controller && { ...controller, setAgent: desktopAssignment.mutateAsync },
    refresh: async () => {
      await Promise.all([managed.refetch(), controller ? desktop.refetch() : undefined]);
    },
  };
}
