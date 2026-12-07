import { unreadOpening, type UnreadOpening } from "@substrate/contracts/messaging/unread-replies";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { followThread, markRead, threadFollowing } from "../../api/read-state";
import { messagingKeys } from "../../keys";
import { useMessagingScope } from "../../scope";
import { useUnreadCounts } from "../conversations/use-conversations";

/**
 * Where a conversation opens and which threads show new replies, as the conversation was when
 * the person opened it. Reading the timeline does not move the divider or clear a reply badge
 * while the screen stays open; opening a thread clears its own badge.
 */
export function useOpeningUnread(
  organizationId: string,
  conversationId: string,
  openThreadId?: string,
) {
  const { data, isPending } = useUnreadCounts(organizationId);
  const [kept, keep] = useState<UnreadOpening>();
  // The first counts the screen sees fix its opening; later reads only add live replies.
  const { next, ...opening } = unreadOpening(
    kept,
    data?.find((item) => item.conversationId === conversationId),
    { conversationId, openThreadId, pending: isPending },
  );
  if (next) keep(next);
  return opening;
}

/**
 * Reads a timeline or thread up to its newest message once that message is on screen and the app
 * is in the foreground. Each newest message is read once; a failed read tries again when the app
 * returns to the foreground or the message shows again.
 */
export function useVisibleRead(
  organizationId: string,
  conversationId: string,
  threadId: string | undefined,
  visibleNewestId: string | undefined,
) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  const read = useRef<string | undefined>(undefined);
  const { mutate } = useMutation({
    mutationFn: (messageId: string) =>
      // `viewing starts a lease that the realtime connection keeps while the screen is open.
      markRead({ organizationId, conversationId, messageId, threadId, viewing: true }),
    onSuccess: () => client.invalidateQueries({ queryKey: messagingKeys.unread(scope) }),
  });
  useEffect(() => {
    if (!visibleNewestId) return;
    const send = () => {
      if (read.current === visibleNewestId || AppState.currentState !== "active") return;
      read.current = visibleNewestId;
      mutate(visibleNewestId, {
        onError: () => {
          if (read.current === visibleNewestId) read.current = undefined;
        },
      });
    };
    send();
    const subscription = AppState.addEventListener("change", send);
    return () => subscription.remove();
  }, [mutate, visibleNewestId]);
}

/** Whether the person follows a thread, and the action that follows or unfollows it. */
export function useThreadFollowing(
  organizationId: string,
  conversationId: string,
  threadId: string,
) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  const key = messagingKeys.threadFollowing(scope, conversationId, threadId);
  const target = { organizationId, conversationId, threadId };
  const state = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      threadFollowing({ organizationId: scope.organizationId, conversationId, threadId }, signal),
    retry: false,
  });
  const follow = useMutation({
    mutationFn: (following: boolean) => followThread({ ...target, following }),
    onSuccess: (next) => {
      client.setQueryData(key, next);
      void client.invalidateQueries({ queryKey: messagingKeys.unread(scope) });
    },
  });
  return { state, follow };
}
