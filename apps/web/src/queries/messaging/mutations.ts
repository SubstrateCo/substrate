import { referenceTokenPattern } from "@substrate/contracts/messaging/references";

import { partialMatchKey, type Query, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { domainTargets, invalidateTargets, searchTargets } from "../targets";
import { appendNewMessages, type MessageLocation } from "./messages/new-messages";
import { messagesQueryOptions } from "./options";
import type { listMessages } from "@/api/messaging/requests";
import type { getProject } from "@/api/tasks/requests";

export function invalidateDirectMessage(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.conversations(organizationId) },
    { queryKey: queryKeys.messagingProfiles(organizationId) },
  ]);
}

/**
 * The targets a realtime viewer refreshes for a new message, except the history, which
 * `updateSentMessageHistory` updates, discussion feeds, which refresh only for the thread, and
 * unread counts, which never count the sender's own messages.
 */
export function invalidateSentMessage(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  body: string,
  threadId?: string,
) {
  const relatedIds = new Set([...body.matchAll(referenceTokenPattern)].map((match) => match[2]!));
  for (const [key, detail] of client.getQueriesData<Awaited<ReturnType<typeof getProject>>>({
    queryKey: queryKeys.projectDetails(organizationId),
  })) {
    if (detail?.tasks.some((task) => relatedIds.has(task.entityId)))
      // SAFETY: project detail keys end with the project ID.
      relatedIds.add(queryKeys.projectEntityId(key) as string);
  }
  const replaced = [
    queryKeys.conversationMessages(organizationId, conversationId),
    queryKeys.related(organizationId),
    queryKeys.messageUnread(organizationId),
  ];
  return invalidateTargets(client, [
    ...domainTargets("messaging", organizationId, conversationId, "messages").filter(
      ({ queryKey }) => !replaced.some((prefix) => partialMatchKey(queryKey, prefix)),
    ),
    ...(threadId
      ? [
          {
            queryKey: queryKeys.related(organizationId),
            inConversation: conversationId,
            inThread: threadId,
          },
        ]
      : []),
    ...[...relatedIds].map((id) => ({ queryKey: queryKeys.related(organizationId, id) })),
    // A sent message may mention any record.
    ...searchTargets(organizationId),
  ]);
}

export async function updateSentMessageHistory(
  client: QueryClient,
  location: MessageLocation,
  messageId: string,
  load?: typeof listMessages,
) {
  const { organizationId, conversationId, threadId } = location;
  if (
    !client.getQueryCache().find({
      queryKey: messagesQueryOptions(organizationId, conversationId, threadId).queryKey,
      exact: true,
    })
  )
    return;
  if (await appendNewMessages(client, location, { messageId, load })) return;
  await invalidateTargets(client, [
    {
      queryKey: messagesQueryOptions(organizationId, conversationId, threadId).queryKey,
      exact: true,
    },
  ]);
}

export function forgetRemovedConversation(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
) {
  client.setQueryData<{ id: string }[]>(queryKeys.conversationList(organizationId), (list) =>
    list?.filter((conversation) => conversation.id !== conversationId),
  );
}

export function invalidateRemovedConversation(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  settledLoads?: ReadonlyMap<Query, Promise<unknown>>,
) {
  return invalidateTargets(
    client,
    [
      ...[
        queryKeys.conversationMessages(organizationId, conversationId),
        queryKeys.conversationLinks(organizationId, conversationId),
        queryKeys.messagePages(organizationId, conversationId),
        queryKeys.messageTargets(organizationId, conversationId),
      ].map((queryKey) => ({ queryKey, mode: "remove" as const })),
      { queryKey: queryKeys.conversations(organizationId) },
      { queryKey: queryKeys.related(organizationId) },
      { queryKey: queryKeys.activity(organizationId) },
      { queryKey: queryKeys.notifications(organizationId) },
      ...searchTargets(organizationId),
    ],
    settledLoads,
  );
}

export function invalidateAddedMembers(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.conversations(organizationId) },
    { queryKey: queryKeys.conversationMessages(organizationId, conversationId) },
    { queryKey: queryKeys.search(organizationId) },
  ]);
}

/** Creating, joining or transferring a conversation changes only the conversation lists. */
export function invalidateConversationLists(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.conversations(organizationId) }]);
}
