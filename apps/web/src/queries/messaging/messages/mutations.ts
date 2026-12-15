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

function cachedMessage(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  messageId: string,
) {
  const pages = client.getQueryCache().findAll({
    queryKey: queryKeys.conversationMessages(organizationId, conversationId),
  });
  for (const page of pages) {
    const message = messageHistoryCache.read(page)?.find((row) => row.id === messageId);
    if (message) return message;
  }
}

export async function invalidateChangedMessage(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  messageId?: string,
  change?: MessageChange,
  { loadUnread = unreadCounts }: { loadUnread?: typeof unreadCounts } = {},
) {
  const message = messageId
    ? cachedMessage(client, organizationId, conversationId, messageId)
    : undefined;
  const targets = domainTargets(
    "messaging",
    organizationId,
    conversationId,
    message ? change : undefined,
    { messageId, threadId: message ? (message.threadId ?? null) : undefined },
  );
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
      { queryKey: queryKeys.recordLabels(organizationId), withLabel: messageId },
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

/** Moves a message and its replies to an internal conversation or thread. */
export function useMoveThread(organizationId: string, conversationId: string, messageId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (destination: { conversationId: string; threadId?: string }) =>
      moveThread({ data: { organizationId, messageId, ...destination } }),
    onSuccess: (_moved, destination) =>
      invalidateTargets(client, [
        // Both timelines change, and the destination may gain former members.
        ...domainTargets("messaging", organizationId, conversationId),
        ...domainTargets("messaging", organizationId, destination.conversationId),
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
