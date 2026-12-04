import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { ErrorState } from "@/components/feedback/states/error-state";
import { ThreadPane } from "@/components/messaging/threads/thread-pane";
import type { Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { messageTargetOptions } from "@/queries/context/links";

export function MeetingThreadChat({
  organizationId,
  conversation,
  threadId,
}: {
  organizationId: string;
  conversation: Conversation;
  threadId: string;
}) {
  const target = useQuery(messageTargetOptions(organizationId, conversation.id, threadId));
  const navigate = useNavigate();
  const link = messageLink(organizationId, conversation.id, threadId);
  if (target.error)
    return (
      <ErrorState
        variant="compact"
        title="Call thread unavailable"
        onRetry={() => void target.refetch()}
      />
    );
  return (
    <ConversationAgentWork
      conversation={conversation}
      onTranscript={(turnId) => void navigate({ ...link, search: { ...link.search, turnId } })}
    >
      <ThreadPane
        conversationId={conversation.id}
        threadId={threadId}
        root={target.data?.root}
        contextMessageIds={[]}
        canPost={conversation.canPost}
      />
    </ConversationAgentWork>
  );
}
