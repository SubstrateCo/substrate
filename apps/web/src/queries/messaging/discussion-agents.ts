import { queryOptions } from "@tanstack/react-query";

import {
  addDiscussionAgent,
  listDiscussionAgents,
  removeDiscussionAgent,
} from "@/api/messaging/requests";
import { useSettlingMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";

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
  const target = { organizationId, containerEntityId };
  const targets = [
    { queryKey: queryKeys.discussionAgents(organizationId, containerEntityId) },
    { queryKey: queryKeys.conversations(organizationId) },
  ];
  return {
    add: useSettlingMutation(
      (agentId: string) => addDiscussionAgent({ data: { ...target, agentId } }),
      targets,
      { errorMessage: "Couldn’t add the agent. Try again." },
    ),
    remove: useSettlingMutation(
      (actorId: string) => removeDiscussionAgent({ data: { ...target, actorId } }),
      targets,
      { errorMessage: "Couldn’t remove the agent. Try again." },
    ),
  };
}
