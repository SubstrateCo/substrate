import type { AgentCatalog, SetAgentAvatarInput } from "@substrate/contracts/agents";

import {
  partialMatchKey,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import {
  deleteAgent,
  saveAgent,
  saveAgentTriggers,
  setAgentAvatar,
  setAgentHomeDevice,
} from "@/api/agents/requests";
import type { SearchInput } from "@/queries/context/search";
import { useInvalidatingMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

function showsAgents(queryKey: QueryKey, userId: string) {
  if (
    partialMatchKey(queryKey, queryKeys.agents(userId)) ||
    partialMatchKey(queryKey, queryKeys.agentWork(userId))
  )
    return true;
  // SAFETY: organization-scoped keys come from queryKeys.organization.
  const organizationId =
    queryKey[0] === "organizations" ? (queryKey[1] as string | undefined) : undefined;
  if (!organizationId) return false;
  if (queryKeys.searches(organizationId).some((prefix) => partialMatchKey(queryKey, prefix))) {
    // SAFETY: both search key families end with their search input.
    const input = queryKey[queryKeys.search(organizationId).length] as SearchInput | undefined;
    return (input?.kinds ?? [input?.kind ?? "all"]).some(
      (kind) => kind === "all" || kind === "agent",
    );
  }
  return [
    queryKeys.conversations(organizationId),
    queryKeys.messagingProfiles(organizationId),
    queryKeys.conversationMessages(organizationId),
    queryKeys.conversationReactions(organizationId),
    queryKeys.messageTargets(organizationId),
    queryKeys.related(organizationId),
    queryKeys.organizationPeople(organizationId),
    queryKeys.projects(organizationId),
    queryKeys.projectDetails(organizationId),
    queryKeys.recordLabels(organizationId),
    queryKeys.responsible(organizationId),
  ].some((prefix) => partialMatchKey(queryKey, prefix));
}

/** Agent names and avatars show in every workspace the cache holds. */
function invalidateAgentViews(client: QueryClient, userId: string) {
  return invalidateTargets(
    client,
    client
      .getQueryCache()
      .findAll({ predicate: ({ queryKey }) => showsAgents(queryKey, userId) })
      .map(({ queryKey }) => ({ queryKey, exact: true })),
  );
}

export function invalidateAgents(client: QueryClient, userId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.agents(userId) }]);
}

export function useAgentMutations(userId: string, errors?: { save?: string }) {
  return {
    save: useInvalidatingMutation(saveAgent, (client) => invalidateAgents(client, userId), {
      errorMessage: errors?.save,
    }),
    remove: useInvalidatingMutation(deleteAgent, (client) => invalidateAgentViews(client, userId)),
  };
}

export function useAgentRunSettingsMutations(
  userId: string,
  agentId: string,
  errors?: { triggers?: string },
) {
  const targets = [
    { queryKey: queryKeys.agents(userId) },
    { queryKey: queryKeys.agentWork(userId) },
  ];
  return {
    home: useInvalidatingMutation(
      (deviceId: string) => setAgentHomeDevice(agentId, deviceId),
      targets,
    ),
    triggers: useInvalidatingMutation(saveAgentTriggers, targets, {
      errorMessage: errors?.triggers,
    }),
  };
}

function withAgentAvatar(catalog: AgentCatalog | undefined, { id, avatar }: SetAgentAvatarInput) {
  if (!catalog) return catalog;
  return {
    ...catalog,
    agents: catalog.agents.map((agent) => (agent.id === id ? { ...agent, avatar } : agent)),
  };
}

export function agentAvatarMutationOptions(client: QueryClient, userId: string) {
  const key = queryKeys.agents(userId);
  return {
    scope: { id: `agent-avatar:${userId}` },
    mutationFn: setAgentAvatar,
    onMutate: async (input: SetAgentAvatarInput) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<AgentCatalog>(key);
      client.setQueryData<AgentCatalog>(key, (catalog) => withAgentAvatar(catalog, input));
      return { previous };
    },
    onError: (
      _error: Error,
      _input: SetAgentAvatarInput,
      context: { previous?: AgentCatalog } | undefined,
    ) => {
      if (context?.previous) client.setQueryData(key, context.previous);
    },
    onSettled: () => invalidateAgentViews(client, userId),
  };
}

export function useAgentAvatarMutation(userId: string) {
  return useMutation(agentAvatarMutationOptions(useQueryClient(), userId));
}
