import type { SaveAgentInput, SaveAgentTriggersInput } from "@substrate/contracts/agents";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { agentRequests } from "./api";
import { agentWorkKeys } from "@/features/agent-work/keys";
import { messagingKeys } from "@/features/messaging/keys";
import type { QueryScope } from "@/queries/keys";

/**
 * Saves, deletes and sets the triggers of the owner's agents. Each one refreshes the agent list;
 * a deletion also refreshes conversations, which lose its direct messages, and its agent work.
 */
export function useAgentMutations(scope: QueryScope) {
  const client = useQueryClient();
  const catalog = () => client.invalidateQueries({ queryKey: messagingKeys.agents(scope) });
  return {
    save: useMutation({
      mutationFn: (input: SaveAgentInput) => agentRequests.save(input),
      onSettled: catalog,
    }),
    remove: useMutation({
      mutationFn: (id: string) => agentRequests.remove({ id }),
      onSettled: () =>
        Promise.all([
          catalog(),
          client.invalidateQueries({ queryKey: messagingKeys.all(scope) }),
          client.invalidateQueries({ queryKey: agentWorkKeys.all(scope) }),
        ]),
    }),
    triggers: useMutation({
      mutationFn: (input: SaveAgentTriggersInput) => agentRequests.triggers(input),
      onSettled: catalog,
    }),
  };
}
