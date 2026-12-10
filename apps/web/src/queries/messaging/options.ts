import { queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";

import {
  getDeleteImpact,
  listConversations,
  listManagedConversations,
  listManagedMembers,
  listMembers,
  listMessages,
} from "@/api/messaging/requests";
import { cachedQuery, startsInAnyOrganization } from "@/queries/cached-data";
import { queryKeys } from "@/queries/keys";

export const managedConversationsQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.managedConversations(organizationId),
    meta: { refreshError: "Couldn’t refresh conversations" },
    queryFn: ({ signal }) => listManagedConversations({ data: { organizationId }, signal }),
    retry: false,
  });

/** One managed conversation's members, which the settings list loads when its member list opens. */
export const managedMembersOptions = (organizationId: string, conversationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.managedConversations(organizationId), "members", conversationId],
    queryFn: ({ signal }) =>
      listManagedMembers({ data: { organizationId, conversationId }, signal }),
    retry: false,
  });

export const conversationMembersOptions = (organizationId: string, conversationId: string) =>
  queryOptions({
    queryKey: queryKeys.conversationMembers(organizationId, conversationId),
    queryFn: ({ signal }) => listMembers({ data: { organizationId, conversationId }, signal }),
    retry: false,
  });

export const deleteImpactQueryOptions = (organizationId: string, conversationId?: string) =>
  queryOptions({
    queryKey: queryKeys.deleteImpact(organizationId, conversationId ?? ""),
    queryFn: conversationId
      ? ({ signal }) => getDeleteImpact({ data: { organizationId, conversationId }, signal })
      : skipToken,
    retry: false,
  });

export const conversationsQueryOptions = (
  organizationId: string,
  conversationId?: string,
  state: "active" | "archived" = "active",
) =>
  queryOptions({
    queryKey: queryKeys.conversationList(organizationId, conversationId, state),
    meta: { refreshError: "Couldn’t refresh conversations" },
    queryFn: ({ signal }) =>
      listConversations({
        data: { organizationId, conversationId, state: state === "archived" ? state : undefined },
        signal,
      }),
    retry: false,
  });

/** One conversation from the loaded Messages list, or else read on its own. */
export async function loadConversation(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
) {
  const listed = client
    .getQueryData(conversationsQueryOptions(organizationId).queryKey)
    ?.find((item) => item.id === conversationId);
  if (listed) return listed;
  const selected = await client.query(conversationsQueryOptions(organizationId, conversationId));
  return selected.find((item) => item.id === conversationId);
}

const conversationLists = queryKeys.conversations("");

/** Lists only: managed, sharing and delete-impact queries share the prefix. */
export const conversationListCache = cachedQuery<typeof conversationsQueryOptions>({
  owns: (queryKey) =>
    startsInAnyOrganization(queryKey, conversationLists) &&
    (queryKey.length === conversationLists.length ||
      (queryKey.length === conversationLists.length + 1 &&
        queryKey[conversationLists.length] === "archived") ||
      (queryKey.length === conversationLists.length + 2 &&
        queryKey[conversationLists.length] === "selected")),
  shows: (conversations) => ({
    subjects: conversations.flatMap(({ subject }) =>
      subject ? [{ entityId: subject.entityId, location: subject.location }] : [],
    ),
  }),
});

export const messagesQueryOptions = (
  organizationId: string,
  conversationId: string | null | undefined,
  threadId?: string,
  options: {
    beforeMessageId?: string;
    aroundMessageId?: string;
    startAfterMessageId?: string;
  } = {},
) =>
  queryOptions({
    queryKey: [...queryKeys.messages(organizationId, conversationId ?? "", threadId), options],
    meta: { refreshError: threadId ? "Couldn't refresh replies" : "Couldn't refresh messages" },
    queryFn: conversationId
      ? ({ signal }) =>
          listMessages({
            data: { organizationId, conversationId, threadId, ...options },
            signal,
          })
      : skipToken,
    retry: false,
  });

/** Every history page of a conversation, its timeline and threads. */
export const messageHistoryCache = cachedQuery<typeof messagesQueryOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, queryKeys.conversationMessages("")),
  shows: (messages) => ({ messages: messages.map((message) => message.id) }),
});
