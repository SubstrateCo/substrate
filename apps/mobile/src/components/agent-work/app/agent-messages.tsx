import { ScrollView } from "react-native";

import { PendingButton } from "../pending-button";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useCreateConversation } from "@/features/messaging/queries/conversations/use-conversation-management";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { MessageCircle } from "lucide-react-native";

/**
 * The Messages view of an agent that has no private conversation yet: start one, or enable the
 * agent first. With a conversation, Messages opens it instead.
 */
export function AgentMessages({
  organizationId,
  agentId,
  name,
  enabled,
  loading,
  error,
  conversationId,
  onRetry,
  onOpen,
  onSettings,
}: {
  organizationId: string;
  agentId: string;
  name: string;
  enabled: boolean;
  loading: boolean;
  error: Error | null;
  conversationId?: string;
  onRetry: () => void;
  onOpen: (conversationId: string) => void;
  onSettings: () => void;
}) {
  const create = useCreateConversation(organizationId);
  if (loading) return <LoadingRows rows={3} label="Loading agent messages" />;
  if (error || create.error)
    return (
      <ErrorState
        error={error ?? create.error}
        noun="agent messages"
        onRetry={() =>
          error ? onRetry() : create.mutate({ kind: "agent_dm", agentIds: [agentId] })
        }
      />
    );
  return (
    <ScrollView contentContainerClassName="pb-10">
      {conversationId ? (
        <EmptyState
          icon={MessageCircle}
          title={`Messages with ${name}`}
          description="Your private conversation with this agent."
          action={
            <Button className="mt-2" onPress={() => onOpen(conversationId)}>
              <Text>Open conversation</Text>
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={MessageCircle}
          title={enabled ? "No conversation yet" : "Agent is disabled"}
          description={
            enabled
              ? `Start a private conversation with ${name}. This won't send a message or wake the agent.`
              : `Enable ${name} in Settings before starting a conversation.`
          }
          action={
            enabled ? (
              <PendingButton
                className="mt-2"
                pending={create.isPending}
                label="Start conversation"
                onPress={() =>
                  create.mutate(
                    { kind: "agent_dm", agentIds: [agentId] },
                    { onSuccess: (created) => onOpen(created.id) },
                  )
                }
              />
            ) : (
              <Button className="mt-2" onPress={onSettings}>
                <Text>Open settings</Text>
              </Button>
            )
          }
        />
      )}
    </ScrollView>
  );
}
