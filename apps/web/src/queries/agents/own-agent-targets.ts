import { useQuery } from "@tanstack/react-query";

import { ownAgentTargets } from "@/lib/agents/own-agent-targets";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { externalAssistantsQueryOptions } from "@/queries/external-assistants/catalog";

/**
 * The owner's enabled agents and external assistants in this workspace, for pickers. Both lists
 * sit under the agents key, so the owner's `agents` hint refreshes them. While `enabled` is
 * false, nothing is read and only cached targets are returned.
 */
export function useOwnAgentTargets(userId: string, organizationId: string, enabled = true) {
  const agents = useQuery({ ...agentCatalogQueryOptions(userId), enabled });
  const assistants = useQuery({
    ...externalAssistantsQueryOptions(userId, organizationId),
    enabled,
  });
  return {
    targets: ownAgentTargets(organizationId, agents.data?.agents, assistants.data?.assistants),
    pending: enabled && (agents.isPending || assistants.isPending),
    error: agents.error ?? assistants.error,
  };
}
