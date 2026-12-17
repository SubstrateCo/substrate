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
import { managedMcpOptions } from "@/queries/agents/managed-mcp";
import { marketplaceConnectionsOptions } from "@/queries/agents/marketplace";
import { mcpConnectionsOptions } from "@/queries/agents/mcp-connections";

export function useCapabilityConnections(
  userId: string,
  organizationId: string,
  requirements: MarketplaceRequirement[],
) {
  const enabled = requirements.length > 0;
  const controller = desktopMcpConnections(organizationId);
  const managedPort = blueprintManagedConnections(organizationId);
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
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- The helper's indexed result is undefined when no compatible connection exists.
      if (suggested)
        return [
          requirement.id,
          `${suggested.tier === "desktop" ? "desktop" : "managed"}:${suggested.id}`,
        ];
      return [requirement.id, requirement.optional ? "skip" : ""];
    }),
  );
  const select = (requirementId: string, value: string) =>
    setOverrides((current) => ({ ...current, [requirementId]: value }));
  const selections = Object.fromEntries(
    requirements.flatMap((requirement): [string, BlueprintRequirementSelection][] => {
      const value = choices[requirement.id];
      if (value === "skip" || value === "local") return [[requirement.id, { kind: value }]];
      if (!value) return [];
      const [kind, ...id] = value.split(":");
      if (kind !== "desktop" && kind !== "managed") return [];
      return [[requirement.id, { kind, connectionId: id.join(":") }]];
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
            `${candidate.tier === "desktop" ? "desktop" : "managed"}:${candidate.id}` === value &&
            marketplaceConnectionMatches(requirement, candidate),
        );
      }));
  return {
    choices,
    select,
    selections,
    views,
    ready,
    loading: enabled && (!sourcesReady || candidates.isPending),
    error: managed.error ?? desktop.error ?? candidates.error,
    canPublish: managed.data?.canPublish ?? false,
    managedPort,
    refresh: async () => {
      await Promise.all([managed.refetch(), controller ? desktop.refetch() : undefined]);
    },
  };
}
