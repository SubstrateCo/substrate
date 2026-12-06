import type { PresenceState } from "@substrate/contracts/presence";

import { memo } from "react";

import { MessageItem } from "../item/message-item";
import type { MessagePageContext } from "@/api/context/links";
import type { Message } from "@/api/messaging/requests";

/**
 * One message of a list. It takes only values that stay equal while the message is unchanged, so
 * a list render re-renders only the rows whose message, author presence or context changed.
 */
export const MessageListRow = memo(function MessageListRow({
  message,
  authorPresence,
  grouped,
  onThread,
  unreadReplies,
  canPost,
  canMoveThread,
  context,
  contextLoading,
  contextError,
  onContextRetry,
}: {
  message: Message;
  authorPresence: PresenceState | "unknown" | undefined;
  grouped: boolean;
  onThread: ((id: string) => void) | undefined;
  unreadReplies: number | undefined;
  canPost: boolean;
  canMoveThread: boolean;
  context: MessagePageContext | undefined;
  contextLoading: boolean;
  contextError: Error | null;
  onContextRetry: () => void;
}) {
  return (
    <MessageItem
      message={message}
      authorPresence={authorPresence}
      grouped={grouped}
      onThread={onThread}
      unreadReplies={unreadReplies}
      canPost={canPost}
      canMoveThread={canMoveThread}
      context={{
        data: context,
        loading: contextLoading,
        error: contextError,
        onRetry: onContextRetry,
      }}
    />
  );
});
