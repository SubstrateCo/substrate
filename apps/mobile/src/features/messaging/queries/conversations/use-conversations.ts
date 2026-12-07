import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";

import { getOrganizationPeople, listAgents } from "../../api/context";
import {
  getMessagingProfile,
  listConversations,
  listMembers,
  unreadCounts,
} from "../../api/conversations";
import { messagingKeys } from "../../keys";
import { useMessagingScope } from "../../scope";
import type { Conversation } from "../../types";
import type { QueryScope } from "@/queries/keys";

const conversationsOptions = (scope: QueryScope, selectedId?: string) =>
  queryOptions({
    queryKey: messagingKeys.conversations(scope, selectedId),
    queryFn: ({ signal }) =>
      listConversations(
        { organizationId: scope.organizationId, conversationId: selectedId },
        signal,
      ),
    retry: false,
  });

export function useConversations(organizationId: string, selectedId?: string) {
  return useQuery(conversationsOptions(useMessagingScope(organizationId), selectedId));
}

/**
 * One conversation. A conversation in the loaded Messages list shows at once, from that list, as
 * on web; one outside it, such as a channel the person left or a record discussion, reads the
 * list with that conversation selected.
 */
export function useConversation(organizationId: string, conversationId: string | undefined) {
  const scope = useMessagingScope(organizationId);
  const base = useQuery(conversationsOptions(scope));
  const listed = conversationId
    ? base.data?.find((conversation) => conversation.id === conversationId)
    : undefined;
  const selected = useQuery({
    ...conversationsOptions(scope, conversationId),
    enabled: !!conversationId && !listed && !base.isPending,
  });
  const list = listed || !conversationId ? base : selected;
  const pending = base.isPending || (!listed && !!conversationId && selected.isPending);
  return {
    data: list.data,
    error: list.error,
    isPending: pending,
    refetch: list.refetch,
    conversation: conversationId
      ? (listed ?? selected.data?.find((conversation) => conversation.id === conversationId))
      : undefined,
  };
}

/**
 * Every member of a conversation. The conversation list carries them, except a channel's people,
 * which load when a view needs them. Undefined while they load.
 */
export function useConversationMembers(
  organizationId: string,
  conversation: { id: string; kind: string; members: Conversation["members"] },
) {
  const scope = useMessagingScope(organizationId);
  const channel = conversation.kind === "channel";
  const members = useQuery({
    queryKey: messagingKeys.members(scope, conversation.id),
    queryFn: ({ signal }) =>
      listMembers(
        { organizationId: scope.organizationId, conversationId: conversation.id },
        signal,
      ),
    enabled: channel,
    retry: false,
  });
  return channel ? members.data : conversation.members;
}

export function useUnreadCounts(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.unread(scope),
    queryFn: ({ signal }) => unreadCounts({ organizationId: scope.organizationId }, signal),
    retry: false,
  });
}

export function useWorkspacePeople(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.people(scope),
    queryFn: ({ signal }) =>
      getOrganizationPeople({ organizationId: scope.organizationId }, signal),
    staleTime: 30_000,
    retry: false,
    select: (people) =>
      people
        .flatMap((person) =>
          person.userId === scope.userId
            ? []
            : [{ id: person.userId, name: person.name, email: person.email, image: person.image }],
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
  });
}

export function useOwnAgents(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.agents(scope),
    queryFn: ({ signal }) => listAgents(signal),
    select: (catalog) => catalog.agents,
  });
}

export function useMessagingProfile(
  organizationId: string,
  conversationId: string,
  actorId: string | undefined,
) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.profile(scope, conversationId, actorId ?? ""),
    queryFn: actorId
      ? ({ signal }) =>
          getMessagingProfile(
            { organizationId: scope.organizationId, conversationId, actorId },
            signal,
          )
      : skipToken,
    staleTime: 60_000,
    retry: false,
  });
}
