import type { AgentSettingsPage } from "@substrate/contracts/agent-work/presentation/agent-sections";
import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AgentActivity, type WorkSelection } from "../activity/agent-activity";
import { useAgentWorkEnv } from "../env";
import { AgentHeader } from "./agent-header";
import { AgentMessages } from "./agent-messages";
import { AgentSettingsMenu } from "@/components/agents/settings/settings-menu";
import { AgentAppearanceSheet } from "@/components/messaging/conversation/agent-appearance-sheet";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { agentStatusOptions } from "@/features/agent-work/queries";
import { useAgentCatalog } from "@/features/agents/queries";
import { useConversations } from "@/features/messaging/queries/conversations/use-conversations";
import { useRealtimeLive } from "@/features/presence/use-presence";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { Unlink } from "lucide-react-native";

export type AgentPageView = "messages" | "work" | "settings";

const viewOptions = [
  { value: "messages", label: "Messages" },
  { value: "work", label: "Work" },
  { value: "settings", label: "Settings" },
] as const;

/**
 * One agent: its face and status, then Messages, Work or Settings. Messages opens the agent's
 * private conversation; without one it offers to start it.
 */
export function AgentPage({
  agentId,
  view,
  selection,
  messageId,
  onView,
  onSelect,
  onTranscript,
  onConversation,
  onSettings,
}: {
  agentId: string;
  view: AgentPageView;
  selection: WorkSelection;
  messageId?: string;
  onView: (view: AgentPageView) => void;
  onSelect: (selection: WorkSelection) => void;
  onTranscript: (turnId: string) => void;
  onConversation: (conversationId: string, messageId?: string) => void;
  onSettings: (page: AgentSettingsPage) => void;
}) {
  const { scope } = useAgentWorkEnv();
  const catalog = useAgentCatalog(scope);
  const statuses = useQuery(agentStatusOptions(scope, useRealtimeLive()));
  const conversations = useConversations(scope.organizationId);
  const agent = catalog.data?.agents.find((item) => item.id === agentId);
  const status = statuses.data?.find((entry) => entry.userAgentId === agentId);
  const direct = agentDirectMessage(conversations.data ?? [], agentId);
  const [appearance, setAppearance] = useState(false);
  // A link to one of the agent's messages opens it in the conversation, once.
  const linked = useRef(false);
  useEffect(() => {
    const opensMessage = view === "messages" && !!messageId && !!direct;
    if (linked.current || !opensMessage) return;
    linked.current = true;
    onConversation(direct.id, messageId);
  }, [view, messageId, direct, onConversation]);
  if (!agent) {
    if (catalog.isPending) return <LoadingRows rows={4} label="Loading agent" />;
    if (catalog.error)
      return (
        <ErrorState error={catalog.error} noun="agent" onRetry={() => void catalog.refetch()} />
      );
    return (
      <EmptyState
        icon={Unlink}
        title="Agent unavailable"
        description="This agent may have been deleted or you may no longer have access."
      />
    );
  }
  let body: ReactNode;
  if (view === "settings")
    body = (
      <AgentSettingsMenu
        onOpen={(page) => (page === "appearance" ? setAppearance(true) : onSettings(page))}
      />
    );
  else if (view === "messages")
    body = (
      <AgentMessages
        organizationId={scope.organizationId}
        agentId={agent.id}
        name={agent.name}
        enabled={agent.enabled}
        loading={conversations.isPending}
        error={conversations.error}
        conversationId={direct?.id}
        onRetry={() => void conversations.refetch()}
        onOpen={(id) => onConversation(id)}
        onSettings={() => onSettings("running")}
      />
    );
  else
    body = (
      <AgentActivity
        agentId={agent.id}
        name={agent.name}
        status={status}
        selection={selection}
        onSelect={onSelect}
        onTranscript={onTranscript}
        onMessage={() => (direct ? onConversation(direct.id) : onView("messages"))}
      />
    );
  return (
    <View className="flex-1">
      <AgentHeader
        agentId={agent.id}
        name={agent.name}
        avatar={agent.avatar}
        status={status}
        conversations={conversations.data ?? []}
        onConversation={(id) => onConversation(id)}
      />
      <SegmentedControl
        variant="line"
        accessibilityLabel="Agent view"
        value={view}
        options={viewOptions}
        onValueChange={(next) => {
          // With a conversation, Messages opens it; the page stays where it was.
          if (next === "messages" && direct) onConversation(direct.id);
          else onView(next);
        }}
      />
      <View className="flex-1">{body}</View>
      {appearance ? (
        <AgentAppearanceSheet
          organizationId={scope.organizationId}
          agentId={agent.id}
          onClose={() => setAppearance(false)}
        />
      ) : null}
    </View>
  );
}
