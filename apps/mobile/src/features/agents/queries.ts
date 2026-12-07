import { queryOptions, useQuery } from "@tanstack/react-query";

import { agentRequests } from "./api";
import { messagingKeys } from "@/features/messaging/keys";
import type { QueryScope } from "@/queries/keys";

/**
 * The owner's agents: the account read that messaging shares. `agents` hints refresh it, and
 * `agent-work` device hints too, since each agent shows whether its desktop is online.
 */
export const agentCatalogOptions = (scope: QueryScope) =>
  queryOptions({
    queryKey: messagingKeys.agents(scope),
    queryFn: ({ signal }) => agentRequests.list(signal),
    retry: false,
  });

export function useAgentCatalog(scope: QueryScope) {
  return useQuery(agentCatalogOptions(scope));
}

/** One agent's avatar code from the catalog, or null while it loads or when it is gone. */
export function useAgentAvatar(scope: QueryScope, agentId: string) {
  const { data } = useQuery({
    ...agentCatalogOptions(scope),
    select: (catalog) => catalog.agents.find((agent) => agent.id === agentId)?.avatar ?? null,
  });
  return data ?? null;
}
