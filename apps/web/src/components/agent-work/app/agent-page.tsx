import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { AgentActivity } from "./agent-activity";
import { AgentMessages } from "./agent-messages";
import { AgentPageView } from "./agent-page-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";
import { agentHeaderStatus } from "@/lib/agent-work/status";
import { agentDirectMessage, conversationTextLabel } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export function AgentPage({
  agentId,
  name,
  avatar,
  enabled,
  status,
  view,
  settingsOpen,
  selectedTurnId,
  selectedItemId,
  messageId,
  onMessageNavigate,
  onViewChange,
  onOpenSettings,
  onTranscript,
  onOpenTranscript,
  onClearWorkSelection,
  onSelectQueue,
  settings,
}: {
  agentId: string;
  name: string;
  avatar: AgentAvatarCode;
  enabled: boolean;
  status?: AgentStatusView;
  view: AgentView;
  settingsOpen: boolean;
  selectedTurnId?: string;
  selectedItemId?: string;
  messageId?: string;
  onMessageNavigate: (target: { messageId?: string; turnId?: string }) => void;
  onViewChange: (view: AgentView) => void;
  onOpenSettings: (page: AgentSettingsPage) => void;
  onTranscript: (turnId: string) => void;
  onOpenTranscript: (turnId: string) => void;
  onClearWorkSelection: () => void;
  onSelectQueue: (itemId: string) => void;
  /** The agent's settings, shown in place of messages or work while open. */
  settings: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const conversations = useQuery(conversationsQueryOptions(organizationId)).data ?? [];
  const header =
    status && agentHeaderStatus(status, agentDirectMessage(conversations, agentId)?.id);
  const place = conversations.find(
    (conversation) => conversation.id === header?.elsewhereConversationId,
  );
  return (
    <AgentPageView
      name={name}
      avatar={avatar}
      status={header}
      elsewhere={
        place && {
          link: messageLink(organizationId, place.id),
          label: conversationTextLabel(place),
        }
      }
      view={view}
      onViewChange={onViewChange}
      settingsOpen={settingsOpen}
      onOpenSettings={() => onOpenSettings("overview")}
      messages={
        <AgentMessages
          agentId={agentId}
          name={name}
          enabled={enabled}
          messageId={messageId}
          turnId={selectedTurnId}
          onNavigate={onMessageNavigate}
          onSettings={() => onOpenSettings("running")}
        />
      }
      work={
        <AgentActivity
          agentId={agentId}
          name={name}
          status={status}
          selectedTurnId={selectedTurnId}
          selectedItemId={selectedItemId}
          onSelectQueue={onSelectQueue}
          onSelectTurn={onTranscript}
          onClearSelection={onClearWorkSelection}
          onTranscript={onOpenTranscript}
          onMessage={() => onViewChange("messages")}
        />
      }
      settings={settings}
    />
  );
}
