import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import {
  deleteMessage,
  editMessage,
  moveThread,
  removeMember,
  settleMessage,
} from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { messageHistoryCache } from "@/queries/messaging/options";
import { domainTargets, invalidateTargets } from "@/queries/targets";

export function invalidateChangedMessage(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  messageId?: string,
) {
  // Callers have the message ID, but not its thread. Reuse the loaded message when available.
  const message = messageId
    ? client
        .getQueryCache()
        .findAll({ queryKey: queryKeys.conversationMessages(organizationId, conversationId) })
        .flatMap((query) => messageHistoryCache.read(query) ?? [])
        .find((row) => row.id === messageId)
    : undefined;
  return invalidateTargets(client, [
    ...domainTargets("messaging", organizationId, conversationId, undefined, {
      messageId,
      threadId: message ? (message.threadId ?? null) : undefined,
    }),
    ...client
      .getQueryCache()
      .findAll({
        queryKey: queryKeys.recordLabels(organizationId),
        predicate: (query) => {
          const ids = query.queryKey[queryKeys.recordLabels(organizationId).length];
          return !messageId || !Array.isArray(ids) || ids.includes(messageId);
        },
      })
      .map(({ queryKey }) => ({ queryKey, exact: true })),
  ]);
}

export function useMessageMutations(
  organizationId: string,
  conversationId: string,
  messageId: string,
) {
  const client = useQueryClient();
  const invalidate = () =>
    invalidateChangedMessage(client, organizationId, conversationId, messageId);
  return {
    edit: useMutation({
      mutationFn: (body: string) => editMessage({ data: { organizationId, messageId, body } }),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: () => deleteMessage({ data: { organizationId, messageId } }),
      onSuccess: invalidate,
    }),
    settle: useMutation({
      mutationFn: (settled: boolean) =>
        settleMessage({ data: { organizationId, messageId, settled } }),
      onSuccess: invalidate,
    }),
  };
}

/** Moves a top-level message and its replies to another channel. */
export function useMoveThread(organizationId: string, conversationId: string, messageId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (destinationId: string) =>
      moveThread({ data: { organizationId, messageId, conversationId: destinationId } }),
    onSuccess: (_moved, destinationId) =>
      invalidateTargets(client, [
        // Both timelines change, and the destination may gain former members.
        ...domainTargets("messaging", organizationId, conversationId),
        ...domainTargets("messaging", organizationId, destinationId),
        { queryKey: queryKeys.messageLocation(organizationId, messageId) },
      ]),
  });
}

export function useRemoveMember(organizationId: string, conversationId: string, actorId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => removeMember({ data: { organizationId, conversationId, actorId } }),
    onSuccess: () =>
      invalidateTargets(client, [
        { queryKey: queryKeys.conversations(organizationId) },
        { queryKey: queryKeys.related(organizationId), inConversation: conversationId },
        { queryKey: queryKeys.messagePages(organizationId, conversationId) },
        { queryKey: queryKeys.messageTargets(organizationId, conversationId) },
        { queryKey: queryKeys.recordDiscussion(organizationId) },
      ]),
  });
}
