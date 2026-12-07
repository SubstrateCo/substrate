import { hashKey, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { detachWork } from "../../api/context";
import {
  deleteMessage,
  editMessage,
  listMessages,
  listReactions,
  moveThread,
  sendMessage,
  settleMessage,
  toggleReaction,
} from "../../api/messages";
import { messagingKeys } from "../../keys";
import { useMessagingScope } from "../../scope";
import { useRefreshMessaging } from "../use-refresh-messaging";
import { refreshWorkLinks } from "../../references/work-links";
import { appendNewMessages, latestHistoryKey } from "./new-messages";

export function useSendMessage(organizationId: string, conversationId: string, threadId?: string) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { body: string; attachmentFileIds: string[]; requestId: string }) => {
      const message: Parameters<typeof sendMessage>[0] = {
        organizationId,
        conversationId,
        threadId,
        body: input.body,
        requestId: input.requestId,
      };
      if (input.attachmentFileIds.length) message.attachmentFileIds = input.attachmentFileIds;
      return sendMessage(message);
    },
    onSuccess: async (sent) => {
      const location = { conversationId, threadId };
      const appended = await appendNewMessages(client, scope, location, {
        messageId: sent.id,
        load: listMessages,
      });
      const history = appended ? hashKey(latestHistoryKey(scope, location)) : undefined;
      await Promise.all([
        client.invalidateQueries({
          queryKey: messagingKeys.all(scope),
          predicate: (query) => query.queryHash !== history,
        }),
        client.invalidateQueries({ queryKey: messagingKeys.searchAll(scope) }),
      ]);
    },
  });
}

/** What every row of a timeline needs: its reactions and the records linked to it. */
export function useMessageRowMutations(organizationId: string, messageId: string) {
  const invalidate = useRefreshMessaging(organizationId);
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  return {
    react: useMutation({
      mutationFn: (emoji: string) => toggleReaction({ organizationId, messageId, emoji }),
      onSuccess: invalidate,
    }),
    unlink: useMutation({
      mutationFn: (entityId: string) => detachWork({ organizationId, messageId, entityId }),
      onSuccess: (_result, entityId) => refreshWorkLinks(client, scope, [entityId]),
    }),
  };
}

/** Edits and deletes one message. Its sheets mount it only while they are open. */
export function useMessageChanges(organizationId: string, messageId: string) {
  const invalidate = useRefreshMessaging(organizationId);
  return {
    edit: useMutation({
      mutationFn: (body: string) => editMessage({ organizationId, messageId, body }),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: () => deleteMessage({ organizationId, messageId }),
      onSuccess: invalidate,
    }),
  };
}

/**
 * Settles or reopens threads. One mutation serves a whole timeline, so rows do not each hold one;
 * the realtime `settles` hint refreshes what shows the message.
 */
export function useSettleThread(organizationId: string) {
  const invalidate = useRefreshMessaging(organizationId);
  return useMutation({
    mutationFn: ({ messageId, settled }: { messageId: string; settled: boolean }) =>
      settleMessage({ organizationId, messageId, settled }),
    onSuccess: invalidate,
  });
}

export function useMoveThread(organizationId: string, messageId: string) {
  const invalidate = useRefreshMessaging(organizationId);
  return useMutation({
    mutationFn: (conversationId: string) =>
      moveThread({ organizationId, messageId, conversationId }),
    onSuccess: invalidate,
  });
}

export function useReactionPeople(organizationId: string, messageId: string, emoji: string) {
  const scope = useMessagingScope(organizationId);
  return useInfiniteQuery({
    queryKey: messagingKeys.reactions(scope, messageId, emoji),
    // SAFETY: the first page has no cursor; later cursors are actor IDs.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      listReactions(
        {
          organizationId: scope.organizationId,
          messageId,
          // "" lists every reaction, with each person's emoji.
          emoji: emoji || undefined,
          afterActorId: pageParam,
          limit: 25,
        },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
}
