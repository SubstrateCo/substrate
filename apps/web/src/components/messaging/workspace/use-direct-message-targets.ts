import { useQuery } from "@tanstack/react-query";

import { useOwnAgentTargets } from "@/queries/agents/own-agent-targets";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

/**
 * The people, agents and external assistants the viewer can start a direct message with. While
 * `enabled` is false, nothing is read and only cached targets are returned.
 */
export function useDirectMessageTargets(organizationId: string, userId: string, enabled = true) {
  const workspacePeople = useQuery({ ...workspacePeopleQueryOptions(organizationId), enabled });
  const people = (workspacePeople.data ?? []).filter((person) => person.id !== userId);
  const own = useOwnAgentTargets(userId, organizationId, enabled);
  return {
    people,
    agents: own.targets,
    loading: enabled && (workspacePeople.isPending || own.pending),
  };
}
