import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { useEffect, useRef, useState } from "react";

import { Composer } from "../composer/composer";
import { MessageItem } from "../messages/item/message-item";
import { MessageList } from "../messages/list/message-list";
import { useMessageContexts } from "../messages/use-message-contexts";
import { useMessageStream } from "../messages/use-message-history";
import { ReplyTarget } from "./reply-target";
import type { MessageTarget } from "@/api/context/links";
import type { Message } from "@/api/messaging/requests";
import {
  AgentWorkMessages,
  AgentWorkSlot,
} from "@/components/agent-work/conversation/agent-work-slot";
import { MobileActivityTarget } from "@/components/agent-work/mobile-activity-target";
import { ConversationTurnTranscript } from "@/components/agent-work/transcript/turn-transcript";
import { FollowAction } from "@/components/feedback/actions/follow-action";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageAside, PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { usePageAsideDismiss } from "@/components/layout/page-layout/use-page-aside-dismiss";
import { QuickReactionProvider } from "@/components/messaging/composer/emoji/emoji-picker";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFocusWhenCovered } from "@/hooks/interaction/use-focus-when-covered";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { messageContextIds } from "@/queries/context/links";
import {
  followThreadOptions,
  threadFollowingOptions,
} from "@/queries/messaging/unread/thread-following";
import { MessagesSquare, X } from "lucide-react";

function ThreadFollowAction({
  organizationId,
  conversationId,
  threadId,
}: {
  organizationId: string;
  conversationId: string;
  threadId: string;
}) {
  const client = useQueryClient();
  const state = useQuery(threadFollowingOptions(organizationId, conversationId, threadId));
  const follow = useMutation(followThreadOptions(client, organizationId, conversationId, threadId));
  if (!state.data) return null;
  return (
    <FollowAction
      following={state.data.following}
      pending={follow.isPending}
      followLabel="Follow thread"
      unfollowLabel="Unfollow thread"
      onToggle={follow.mutate}
    />
  );
}

export function ThreadPane({
  conversationId,
  threadId,
  root,
  contextMessageIds,
  targetMessage,
  canPost = true,
  canMoveThreads = false,
}: {
  conversationId: string;
  threadId: string;
  root?: Message;
  contextMessageIds: string[];
  targetMessage?: Message;
  canPost?: boolean;
  canMoveThreads?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const readOnly = !root || !!root.deletedAt || !!root.settledAt;
  const {
    messages: replies,
    rows,
    resource,
    history,
    empty,
    onLatestVisibleChange,
  } = useMessageStream({
    organizationId,
    conversationId,
    threadId,
    aroundMessageId: targetMessage?.threadId ? targetMessage.id : undefined,
    markEmptyAsRead: true,
  });
  const replyRows = rows.filter((message) => message.id !== threadId);
  const [replyId, setReplyId] = useState<string>();
  const target =
    replyId && [root, ...replyRows].find((row) => row?.id === replyId && !row.deletedAt);

  const rootIds = root && !root.deletedAt ? [root.id] : [];
  const reuseContext = rootIds.length > 0 && contextMessageIds.includes(rootIds[0]!);
  const rootContext = useMessageContexts({
    conversationId,
    messageIds: reuseContext ? contextMessageIds : rootIds,
    refetchOnMount: !reuseContext,
  }).forMessage(root?.id);

  const rootMessage = root && (
    <>
      <div className="border-b pb-2">
        <MessageItem
          threadRoot
          message={root}
          canPost={canPost}
          canMoveThread={canMoveThreads}
          context={rootContext}
        />
      </div>
      {/* Keep owner decisions beside the message they answer. */}
      <AgentWorkSlot messageId={root.id} fromAgent={root.authorType === "agent"} />
    </>
  );

  return (
    <ReplyTarget value={canPost && !readOnly ? setReplyId : null}>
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
          <PageBody
            variant="pane"
            footer={
              canPost &&
              !readOnly && (
                <>
                  {target && (
                    <div className="flex items-center gap-2 px-4 text-sm">
                      <span className="truncate">
                        Replying to {target.authorName}: {target.body}
                      </span>
                      <IconAction label="Cancel direct reply" onClick={() => setReplyId(undefined)}>
                        <X aria-hidden="true" />
                      </IconAction>
                    </div>
                  )}
                  <Composer
                    conversationId={conversationId}
                    threadId={threadId}
                    label="Reply in thread"
                    replyToMessageId={target ? target.id : undefined}
                    onReplySent={(id) =>
                      setReplyId((current) => (current === id ? undefined : current))
                    }
                  />
                </>
              )
            }
          >
            {!resource.data ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-4">
                <div className="shrink-0">
                  <QuickReactionProvider>{rootMessage}</QuickReactionProvider>
                </div>
                <MessageLoading label="Loading replies" />
              </div>
            ) : (
              <MessageList
                messages={replyRows}
                linkedMessageId={targetMessage?.id}
                highlightedMessageId={targetMessage?.threadId ? targetMessage.id : undefined}
                conversationId={conversationId}
                history={history}
                jumpLabel="Latest replies"
                canPost={canPost}
                canMoveThreads={canMoveThreads}
                readOnly={readOnly}
                previousDate={root?.createdAt}
                onLatestVisibleChange={onLatestVisibleChange}
                header={
                  <>
                    {rootMessage}
                    {empty && <ContentNotice icon={MessagesSquare} title="No replies yet" />}
                  </>
                }
                itemsLabel="replies"
              />
            )}
          </PageBody>
        )}
      </AgentWorkMessages>
    </ReplyTarget>
  );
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
  target: Pick<UseQueryResult<MessageTarget>, "data" | "error">;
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
  usePageAsideDismiss(onClose, true, "Thread");
  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  useFocusWhenCovered(close);
  const root = timeline.find((message) => message.id === messageId && !message.threadId);
  const thread: Pick<MessageTarget, "root" | "message"> | undefined =
    target ?? (root && { root, message: root });
  const activeThreadId = thread?.root.id;
  const canFollow =
    activeThreadId &&
    !thread.root.deletedAt &&
    !thread.root.settledAt &&
    conversation.joined &&
    conversation.kind !== "discussion";

  return (
    <PageAside aria-label="Thread" animate={false}>
      <PageHeader
        variant="pane"
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            Thread
            <span className="grid min-w-0 shrink-0 grid-cols-1">
              <Button variant="link" size="xs" onClick={onClose}>
                <span className="truncate font-normal text-muted-foreground">
                  {conversationTextLabel(conversation)}
                </span>
              </Button>
            </span>
          </span>
        }
        actions={
          <>
            <MobileActivityTarget header="thread" />
            {canFollow && (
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
          contextMessageIds={messageContextIds(timeline)}
          root={thread.root}
          targetMessage={thread.message}
          canPost={conversation.canPost}
          canMoveThreads={!conversation.partner && conversation.canPost}
        />
      ) : (
        <MessageLoading label="Loading replies" />
      )}
    </PageAside>
  );
}
