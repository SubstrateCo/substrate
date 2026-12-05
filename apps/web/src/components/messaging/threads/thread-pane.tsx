import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { PaneState } from "../../feedback/states/pane-state";
import { Composer } from "../composer/composer";
import { MessageItem } from "../messages/item/message-item";
import { MessageList } from "../messages/list/message-list";
import { useMessageHistory } from "../messages/use-message-history";
import { ThreadFollowAction } from "./thread-follow-action";
import type { MessageTarget } from "@/api/context/links";
import type { Message } from "@/api/messaging/requests";
import {
  AgentWorkMessages,
  AgentWorkNotice,
} from "@/components/agent-work/conversation/agent-work-slot";
import { ConversationTurnTranscript } from "@/components/agent-work/transcript/turn-transcript";
import type { MessageContextState } from "@/components/context/references/use-message-references";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PageHeader } from "@/components/layout/page-header";
import { PageAside } from "@/components/layout/page-layout";
import { ChannelMeetingAction } from "@/components/meetings/conversation/channel-meeting-action";
import { threadMeetingTarget } from "@/components/meetings/conversation/meeting-scope";
import { JumpToLatest } from "@/components/messaging/messages/message-history";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { useActorPresence } from "@/components/presence/use-presence";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFocusWhenCovered } from "@/hooks/use-focus-when-covered";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";
import { messagePageOptions } from "@/queries/context/links";
import { useConversationRead } from "@/queries/messaging/unread/read-state";
import { MessagesSquare, X } from "lucide-react";

export function ThreadPane({
  conversationId,
  threadId,
  root,
  contextMessageIds,
  targetMessage,
  canPost = true,
}: {
  conversationId: string;
  threadId: string;
  root?: Message;
  contextMessageIds: string[];
  targetMessage?: Message;
  canPost?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const { messages: replies, history } = useMessageHistory({
    organizationId,
    conversationId,
    threadId,
    aroundMessageId: targetMessage?.threadId ? targetMessage.id : undefined,
  });
  const rows = replies.data ?? [];
  const resource = resourceState(replies);
  const replyRows = rows.filter((message) => message.id !== threadId);
  const empty = !!resource.data && !replyRows.length && !history.hasPrevious;
  const [latestVisible, setLatestVisible] = useState(false);
  useConversationRead(
    organizationId,
    conversationId,
    !replies.error && !replies.isPlaceholderData && !history.hasPrevious && (empty || latestVisible)
      ? rows.at(-1)?.id
      : undefined,
    threadId,
  );
  const rootContext = useRootContext(organizationId, conversationId, contextMessageIds, root);
  const presence = useActorPresence(root?.authorType === "human" ? [root.authorActorEntityId] : []);
  const rootMessage = root && (
    <div className="border-b pb-2">
      <MessageItem
        threadRoot
        message={root}
        authorPresence={
          root.authorType === "human"
            ? (presence[root.authorActorEntityId] ?? "unknown")
            : undefined
        }
        canPost={canPost}
        context={rootContext}
      />
    </div>
  );
  return (
    <AgentWorkMessages
      messageIds={new Set([...rows.map((message) => message.id), ...(root ? [root.id] : [])])}
      threadId={threadId}
    >
      {resource.status === "error" || resource.status === "unavailable" ? (
        <PaneState
          label="Thread unavailable"
          error={replies.error}
          onRetry={resource.status === "unavailable" ? undefined : () => replies.refetch()}
        />
      ) : (
        <>
          {resource.status === "stale" && (
            <StaleNotice className="px-4 py-2" title="Replies may be out of date." />
          )}
          {!resource.data || empty ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-4">
              <div className="shrink-0">{rootMessage}</div>
              {!resource.data ? (
                <MessageLoading label="Loading replies" />
              ) : (
                <ContentNotice
                  icon={MessagesSquare}
                  title="No replies yet"
                  description={canPost ? "Reply below to start the thread." : undefined}
                />
              )}
            </div>
          ) : (
            <MessageList
              messages={replyRows}
              conversationId={conversationId}
              olderPage={history.hasPrevious}
              sending={history.sending}
              canPost={canPost}
              previousDate={root?.createdAt}
              onLatestVisibleChange={setLatestVisible}
              header={rootMessage}
              older={history.older}
              newer={history.newer}
              itemsLabel="replies"
              footer={<JumpToLatest label="Latest replies" {...history} />}
            />
          )}
          <div className="mt-auto shrink-0">
            <AgentWorkNotice threadId={threadId} />
            {canPost && (
              <Composer
                conversationId={conversationId}
                threadId={threadId}
                label="Reply in thread"
              />
            )}
          </div>
        </>
      )}
    </AgentWorkMessages>
  );
}

function useRootContext(
  organizationId: string,
  conversationId: string,
  contextMessageIds: string[],
  root?: Message,
): MessageContextState {
  const reuseContext = !!root && contextMessageIds.includes(root.id);
  const rootMessageIds = root ? [root.id] : [];
  const rootContext = useQuery({
    ...messagePageOptions(
      organizationId,
      conversationId,
      reuseContext ? contextMessageIds : rootMessageIds,
    ),
    refetchOnMount: !reuseContext,
  });
  return {
    data: rootContext.data?.find((row) => row.messageId === root?.id),
    loading: rootContext.isPending,
    error: rootContext.error,
    onRetry: () => void rootContext.refetch(),
  };
}

/** The conversation's aside: an agent turn's transcript, or the open thread. */
export function ConversationAside({
  conversation,
  messageId,
  turnId,
  target,
  timeline,
  onTranscriptClose,
  onThreadClose,
}: {
  conversation: Conversation;
  messageId?: string;
  turnId?: string;
  target: UseQueryResult<MessageTarget>;
  timeline: Message[];
  onTranscriptClose: () => void;
  onThreadClose: () => void;
}) {
  if (turnId)
    return (
      <ConversationTurnTranscript
        key={turnId}
        conversation={conversation}
        turnId={turnId}
        onClose={onTranscriptClose}
      />
    );
  if (!messageId || target.error) return null;
  return (
    <ThreadAside
      conversation={conversation}
      messageId={messageId}
      target={target.data}
      timeline={timeline}
      onClose={onThreadClose}
    />
  );
}

function ThreadAside({
  conversation,
  messageId,
  target,
  timeline,
  onClose,
}: {
  conversation: Conversation;
  messageId: string;
  target?: MessageTarget;
  timeline: Message[];
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useFocusWhenCovered(close);
  const root = timeline.find((message) => message.id === messageId && !message.threadId);
  const thread: Pick<MessageTarget, "root" | "message"> | undefined =
    target ?? (root && { root, message: root });
  const activeThreadId = thread?.root.id;
  return (
    <PageAside aria-label="Thread" animate={false}>
      <PageHeader
        variant="pane"
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            Thread
            <Button variant="link" size="xs" className="min-w-0" onClick={onClose}>
              <span className="truncate font-normal text-muted-foreground">
                {conversationTextLabel(conversation)}
              </span>
            </Button>
          </span>
        }
        actions={
          <>
            {thread &&
              conversation.joined &&
              ["channel", "dm", "group"].includes(conversation.kind) && (
                <ChannelMeetingAction
                  organizationId={organizationId}
                  conversation={conversation}
                  threadHeader
                  {...threadMeetingTarget(thread.root)}
                />
              )}
            {activeThreadId && conversation.joined && conversation.kind !== "discussion" && (
              <ThreadFollowAction
                organizationId={organizationId}
                conversationId={conversation.id}
                threadId={activeThreadId}
              />
            )}
            <IconAction label="Close thread" ref={close} onClick={onClose}>
              <X />
            </IconAction>
          </>
        }
      />
      {activeThreadId ? (
        <ThreadPane
          key={activeThreadId}
          conversationId={conversation.id}
          threadId={activeThreadId}
          contextMessageIds={timeline.map((message) => message.id)}
          root={thread.root}
          targetMessage={thread.message}
          canPost={conversation.canPost}
        />
      ) : (
        <MessageLoading label="Loading replies" />
      )}
    </PageAside>
  );
}
