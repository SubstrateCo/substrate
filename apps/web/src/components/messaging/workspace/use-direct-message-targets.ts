import { useQuery } from "@tanstack/react-query";

import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

/** The people and agents the viewer can start a direct message with. */
export function useDirectMessageTargets(organizationId: string, userId: string) {
  const workspacePeople = useQuery(workspacePeopleQueryOptions(organizationId));
  const people = (workspacePeople.data ?? []).filter((person) => person.id !== userId);
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const agents = (catalog.data?.agents ?? []).filter((agent) => agent.enabled);
  return { people, agents };
}
