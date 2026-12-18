import { useQuery } from "@tanstack/react-query";

import { ownAgentTargets } from "@/lib/agents/own-agent-targets";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";

/**
 * The owner's enabled agents of both kinds in this workspace, for pickers: one list, which the
 * owner's `agents` hint refreshes. While `enabled` is false, nothing is read and only cached
 * targets are returned.
 */
export function useOwnAgentTargets(userId: string, organizationId: string, enabled = true) {
  const agents = useQuery({ ...agentCatalogQueryOptions(userId), enabled });
  return {
    targets: ownAgentTargets(organizationId, agents.data?.agents),
    pending: enabled && agents.isPending,
    error: agents.error,
  };
}
