import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export function useRoutineDestination(routine: AgentRoutineView) {
  const { organizationId } = useWorkspaceScope();
  const { conversationId, threadId } = routine.destination;
  const destination = useQuery(conversationsQueryOptions(organizationId, conversationId));
  const conversation = resourceState(destination).data?.find((row) => row.id === conversationId);
  if (!conversation)
    return {
      available: false,
      label: destination.isPending ? "Loading destination…" : "A conversation you can’t open",
    };
  return {
    available: true,
    label: threadId
      ? `Thread in ${conversationName(conversation)}`
      : conversationName(conversation),
  };
}
