import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import {
  addDiscussionAgent,
  listDiscussionAgents,
  removeDiscussionAgent,
} from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

/** The agents that join each discussion of the records in a container, such as a project. */
export const discussionAgentsQueryOptions = (organizationId: string, containerEntityId: string) =>
  queryOptions({
    queryKey: queryKeys.discussionAgents(organizationId, containerEntityId),
    queryFn: ({ signal }) =>
      listDiscussionAgents({ data: { organizationId, containerEntityId }, signal }),
    retry: false,
  });

/** Adding an agent also joins it to the container's open discussions. */
export function useDiscussionAgentMutations(organizationId: string, containerEntityId: string) {
  const client = useQueryClient();
  const target = { organizationId, containerEntityId };
  const onSettled = () =>
    invalidateTargets(client, [
      { queryKey: queryKeys.discussionAgents(organizationId, containerEntityId) },
      { queryKey: queryKeys.conversations(organizationId) },
    ]);
  return {
    add: useMutation({
      mutationFn: (agentId: string) => addDiscussionAgent({ data: { ...target, agentId } }),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (actorId: string) => removeDiscussionAgent({ data: { ...target, actorId } }),
      onSettled,
    }),
  };
}
