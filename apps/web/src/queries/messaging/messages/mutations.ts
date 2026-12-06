import { hashKey, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { unreadCounts } from "@/api/messaging/read-state";
import {
  deleteMessage,
  editMessage,
  moveThread,
  removeMember,
  settleMessage,
} from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { messageHistoryCache } from "@/queries/messaging/options";
import { canPatchUnread, patchConversationUnread } from "@/queries/messaging/unread/read-state";
import { domainTargets, invalidateTargets } from "@/queries/targets";

/** What an edit, deletion or settlement of a message changes, as its realtime hint names it. */
export type MessageChange = "edits" | "settles";

/** The mutation key of this client's change of a message, which its realtime echo matches. */
export const messageChangeKey = (
  organizationId: string,
  conversationId: string,
  change: MessageChange,
  messageId: string,
) => [...queryKeys.messages(organizationId, conversationId), change, messageId] as const;

export async function invalidateChangedMessage(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  messageId?: string,
  change?: MessageChange,
  { loadUnread = unreadCounts }: { loadUnread?: typeof unreadCounts } = {},
) {
  // Callers have the message ID, but not its thread. Reuse the loaded message when available.
  const message = messageId
    ? client
        .getQueryCache()
        .findAll({ queryKey: queryKeys.conversationMessages(organizationId, conversationId) })
        .flatMap((query) => messageHistoryCache.read(query) ?? [])
        .find((row) => row.id === messageId)
    : undefined;
  // Without the loaded message, its thread is unknown, so the whole conversation refreshes.
  const targets = domainTargets(
    "messaging",
    organizationId,
    conversationId,
    message ? change : undefined,
    { messageId, threadId: message ? (message.threadId ?? null) : undefined },
  );
  // A change of one message changes only its conversation's unread row.
  const unread = hashKey(queryKeys.messageUnread(organizationId));
  const recount =
    !!message &&
    targets.some((target) => hashKey(target.queryKey) === unread) &&
    canPatchUnread(client, organizationId);
  const recounted =
    recount &&
    patchConversationUnread(client, { organizationId, conversationId }, { load: loadUnread }).then(
      async (applied) => {
        if (!applied)
          await invalidateTargets(client, [{ queryKey: queryKeys.messageUnread(organizationId) }]);
      },
    );
  await Promise.all([
    recounted,
    invalidateTargets(client, [
      ...(recount ? targets.filter((target) => hashKey(target.queryKey) !== unread) : targets),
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
    ]),
  ]);
}

export function useMessageMutations(
  organizationId: string,
  conversationId: string,
  messageId: string,
) {
  const client = useQueryClient();
  const invalidate = (change: MessageChange) => () =>
    invalidateChangedMessage(client, organizationId, conversationId, messageId, change);
  const key = (change: MessageChange) =>
    messageChangeKey(organizationId, conversationId, change, messageId);
  return {
    edit: useMutation({
      mutationKey: key("edits"),
      mutationFn: (body: string) => editMessage({ data: { organizationId, messageId, body } }),
      onSuccess: invalidate("edits"),
    }),
    remove: useMutation({
      mutationKey: key("edits"),
      mutationFn: () => deleteMessage({ data: { organizationId, messageId } }),
      onSuccess: invalidate("edits"),
    }),
    settle: useMutation({
      mutationKey: key("settles"),
      mutationFn: (settled: boolean) =>
        settleMessage({ data: { organizationId, messageId, settled } }),
      onSuccess: invalidate("settles"),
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
