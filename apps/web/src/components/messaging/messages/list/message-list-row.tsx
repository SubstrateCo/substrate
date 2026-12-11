import { memo } from "react";

import { MessageItem } from "../item/message-item";
import type { MessagePageContext } from "@/api/context/links";
import type { Message } from "@/api/messaging/requests";

/**
 * One message of a list. It takes only values that stay equal while the message is unchanged, so
 * a list render re-renders only the rows whose message or context changed.
 */
export const MessageListRow = memo(function MessageListRow({
  message,
  grouped,
  arriving,
  activeThread,
  onThread,
  unreadReplies,
  canPost,
  readOnly,
  canMoveThread,
  context,
  contextLoading,
  contextError,
  onContextRetry,
}: {
  message: Message;
  grouped: boolean;
  arriving: boolean;
  activeThread: boolean;
  onThread: ((id: string) => void) | undefined;
  unreadReplies: number | undefined;
  canPost: boolean;
  readOnly: boolean;
  canMoveThread: boolean;
  context: MessagePageContext | undefined;
  contextLoading: boolean;
  contextError: Error | null;
  onContextRetry: () => void;
}) {
  return (
    <MessageItem
      message={message}
      grouped={grouped}
      arriving={arriving}
      activeThread={activeThread}
      onThread={onThread}
      unreadReplies={unreadReplies}
      canPost={canPost}
      readOnly={readOnly}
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
