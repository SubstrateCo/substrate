import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import { AgentMessagesEmpty } from "./agent-messages-empty";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageHeader } from "@/components/layout/page-header";
import { ConversationLinks } from "@/components/links/conversation-links";
import { ConversationPane } from "@/components/messaging/conversations/conversation-pane";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export function AgentMessages({
  agentId,
  name,
  enabled,
  messageId,
  turnId,
  onNavigate,
  onSettings,
}: {
  agentId: string;
  name: string;
  enabled: boolean;
  messageId?: string;
  turnId?: string;
  onNavigate: (target: { messageId?: string; turnId?: string }) => void;
  onSettings: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const conversation = agentDirectMessage(conversations.data ?? [], agentId);
  const { mutate, isPending, error } = useDirectMessage(organizationId);
  if (conversation)
    return (
      <ConversationPane
        key={conversation.id}
        conversation={conversation}
        messageId={messageId}
        turnId={turnId}
        header={
          <PageHeader
            variant="pane"
            title="Messages"
            actions={
              <ConversationLinks
                conversationId={conversation.id}
                onMessage={(id) => onNavigate({ messageId: id })}
              />
            }
          />
        }
        onNavigate={onNavigate}
      />
    );
  if (conversations.error || error)
    return (
      <PaneState
        label="Couldn’t open agent messages"
        error={conversations.error ?? error}
        onRetry={() => {
          if (conversations.error) void conversations.refetch();
          else mutate({ agentIds: [agentId] });
        }}
      />
    );
  if (conversations.isPending) return <MessageLoading label="Loading agent messages" />;
  return (
    <AgentMessagesEmpty
      name={name}
      enabled={enabled}
      pending={isPending}
      onStart={() => mutate({ agentIds: [agentId] })}
      onSettings={onSettings}
    />
  );
}
