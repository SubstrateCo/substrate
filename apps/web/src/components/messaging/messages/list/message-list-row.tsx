import { memo, type ComponentProps } from "react";

import { MessageItem } from "../item/message-item";
import type { MessagePageContext } from "@/api/context/links";

/**
 * One message of a list. It takes only values that stay equal while the message is unchanged, so
 * a list render re-renders only the rows whose message or context changed.
 */
export const MessageListRow = memo(function MessageListRow({
  context,
  contextLoading,
  contextError,
  onContextRetry,
  ...item
}: Omit<ComponentProps<typeof MessageItem>, "context" | "threadRoot"> & {
  context?: MessagePageContext;
  contextLoading: boolean;
  contextError: Error | null;
  onContextRetry: () => void;
}) {
  return (
    <MessageItem
      {...item}
      context={{
        data: context,
        loading: contextLoading,
        error: contextError,
        onRetry: onContextRetry,
      }}
    />
  );
});
