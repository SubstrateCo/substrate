import { useQuery } from "@tanstack/react-query";

import { Fragment, type ReactNode } from "react";

import { MessageItem } from "../item/message-item";
import type { Message } from "@/api/messaging/requests";
import { usePendingAgentReply } from "@/components/agent-work/conversation/agent-work-context";
import { DayDivider } from "@/components/messaging/messages/list/day-divider";
import { messageRows } from "@/components/messaging/messages/list/message-grouping";
import { MessageList as MessageListView } from "@/components/messaging/messages/list/message-list-view";
import { NewMessagesDivider } from "@/components/messaging/messages/list/new-messages-divider";
import { useActorPresence } from "@/components/presence/use-presence";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isSameDay } from "@/lib/format/date";
import { messagePageOptions } from "@/queries/context/links";

export function MessageList({
  messages,
  conversationId,
  onThread,
  header,
  footer,
  previousDate,
  olderPage,
  sending,
  canPost = true,
  firstUnreadMessageId,
  unreadReplies,
  positionReady,
  openingPosition,
  onLatestVisibleChange,
}: {
  messages: Message[];
  conversationId: string;
  onThread?: (id: string) => void;
  header?: ReactNode;
  footer?: ReactNode;
  previousDate?: Message["createdAt"];
  olderPage?: boolean;
  sending?: boolean;
  canPost?: boolean;
  firstUnreadMessageId?: string | null;
  unreadReplies?: ReadonlyMap<string, number>;
  positionReady?: boolean;
  openingPosition?: "unread" | "latest";
  onLatestVisibleChange?: (visible: boolean) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const context = useQuery(
    messagePageOptions(
      organizationId,
      conversationId,
      messages.map((message) => message.id),
    ),
  );
  const contextById = new Map(context.data?.map((row) => [row.messageId, row]));
  const presence = useActorPresence(
    messages
      .filter((message) => message.authorType === "human")
      .map((message) => message.authorActorEntityId),
  );
  const pendingAgentReply = usePendingAgentReply();
  return (
    <MessageListView
      lastId={messages.at(-1)?.id}
      header={header}
      footer={footer}
      olderPage={olderPage}
      sending={sending}
      positionReady={positionReady}
      openingPosition={openingPosition}
      onLatestVisibleChange={onLatestVisibleChange}
    >
      {messageRows(messages).map(({ message, newDay, grouped }, index) => (
        <Fragment key={message.id}>
          {newDay &&
            !(index === 0 && previousDate && isSameDay(previousDate, message.createdAt)) && (
              <DayDivider date={message.createdAt} />
            )}
          {message.id === firstUnreadMessageId && <NewMessagesDivider />}
          <MessageItem
            message={message}
            authorPresence={
              message.authorType === "human"
                ? (presence[message.authorActorEntityId] ?? "unknown")
                : undefined
            }
            grouped={grouped && !pendingAgentReply(messages[index - 1]?.id ?? "")}
            onThread={onThread}
            unreadReplies={unreadReplies?.get(message.id)}
            canPost={canPost}
            context={{
              data: contextById.get(message.id),
              loading: context.isPending,
              error: context.error,
              onRetry: () => context.refetch(),
            }}
          />
        </Fragment>
      ))}
    </MessageListView>
  );
}
