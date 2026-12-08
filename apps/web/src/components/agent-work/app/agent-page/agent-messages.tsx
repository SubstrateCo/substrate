import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageHeader } from "@/components/layout/page-header";
import { ConversationLinks } from "@/components/links/conversation-links";
import { ConversationPane } from "@/components/messaging/conversations/conversation-pane";
import { MessageLoading } from "@/components/messaging/messages/message-loading";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { MessageCircle } from "lucide-react";

/** The links shared in the agent's direct conversation, once it has one. */
export function AgentConversationLinks({
  agentId,
  onMessage,
}: {
  agentId: string;
  onMessage: (messageId: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const conversation = agentDirectMessage(conversations.data ?? [], agentId);
  if (!conversation) return null;
  return <ConversationLinks conversationId={conversation.id} onMessage={onMessage} />;
}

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
  const desktop = useMediaQuery("(min-width: 768px)");
  if (conversation)
    return (
      <ConversationPane
        key={conversation.id}
        conversation={conversation}
        messageId={messageId}
        turnId={turnId}
        // Phones name this view in the agent's tabs and show its links in the agent's header.
        header={
          desktop && (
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
          )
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
    <ContentNotice
      icon={MessageCircle}
      title={enabled ? "No conversation yet" : "Agent is disabled"}
      description={
        enabled
          ? `Start a private conversation with ${name}. This won’t send a message or wake the agent.`
          : `Enable ${name} in Settings before starting a conversation.`
      }
      action={
        enabled ? (
          <PendingButton pending={isPending} onClick={() => mutate({ agentIds: [agentId] })}>
            Start conversation
          </PendingButton>
        ) : (
          <Button onClick={onSettings}>Open settings</Button>
        )
      }
    />
  );
}
