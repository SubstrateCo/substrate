import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { Composer } from "../composer/composer";
import { MessageItem } from "../messages/item/message-item";
import { MessageList } from "../messages/list/message-list";
import { useMessageHistory } from "../messages/use-message-history";
import type { Message } from "@/api/messaging/requests";
import {
  AgentWorkMessages,
  AgentWorkNotice,
} from "@/components/agent-work/conversation/agent-work-slot";
import type { MessageContextState } from "@/components/context/references/message-context";
import { ContentNotice } from "@/components/feedback/content-notice";
import { JumpToLatest, OlderMessages } from "@/components/messaging/messages/message-history";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { ThreadPane as ThreadPaneView } from "@/components/messaging/threads/thread-pane-view";
import { useActorPresence } from "@/components/presence/use-presence";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { messagePageOptions } from "@/queries/context/links";
import { useConversationRead } from "@/queries/messaging/unread/read-state";
import { MessagesSquare } from "lucide-react";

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
  const {
    messages: replies,
    history,
    loadOlder,
  } = useMessageHistory({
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
      <ThreadPaneView
        state={resource.status}
        error={replies.error}
        onRetry={() => void replies.refetch()}
        replies={
          <ThreadReplies
            root={rootMessage}
            loaded={!!resource.data}
            empty={empty}
            canPost={canPost}
            list={
              <MessageList
                messages={replyRows}
                conversationId={conversationId}
                olderPage={history.hasPrevious}
                sending={history.sending}
                canPost={canPost}
                previousDate={root?.createdAt}
                onLatestVisibleChange={setLatestVisible}
                header={
                  <>
                    {rootMessage}
                    <OlderMessages
                      label="Older replies"
                      {...history}
                      onOlder={() => loadOlder(rows[0]?.id)}
                    />
                  </>
                }
                footer={<JumpToLatest label="Latest replies" {...history} />}
              />
            }
          />
        }
        composer={
          <>
            <AgentWorkNotice threadId={threadId} />
            {canPost && (
              <Composer
                conversationId={conversationId}
                threadId={threadId}
                label="Reply in thread"
              />
            )}
          </>
        }
      />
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

function ThreadReplies({
  root,
  loaded,
  empty,
  canPost,
  list,
}: {
  root: ReactNode;
  loaded: boolean;
  empty: boolean;
  canPost: boolean;
  list: ReactNode;
}) {
  if (!loaded || empty)
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-4">
        <div className="shrink-0">{root}</div>
        {!loaded ? (
          <MessageLoading label="Loading replies" />
        ) : (
          <ContentNotice
            icon={MessagesSquare}
            title="No replies yet"
            description={canPost ? "Reply below to start the thread." : undefined}
          />
        )}
      </div>
    );
  return list;
}
