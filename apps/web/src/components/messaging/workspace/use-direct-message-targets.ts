import { useQuery } from "@tanstack/react-query";

import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

/**
 * The people and agents the viewer can start a direct message with. While `enabled` is false,
 * nothing is read and only cached targets are returned.
 */
export function useDirectMessageTargets(organizationId: string, userId: string, enabled = true) {
  const workspacePeople = useQuery({ ...workspacePeopleQueryOptions(organizationId), enabled });
  const people = (workspacePeople.data ?? []).filter((person) => person.id !== userId);
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled });
  const agents = (catalog.data?.agents ?? []).filter((agent) => agent.enabled);
  return { people, agents, loading: enabled && (workspacePeople.isPending || catalog.isPending) };
}
