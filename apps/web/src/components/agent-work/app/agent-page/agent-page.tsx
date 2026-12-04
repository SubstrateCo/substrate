import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { AgentPageView } from "./agent-page-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { AgentView } from "@/lib/agent-work/agent-sections";
import { agentHeaderStatus } from "@/lib/agent-work/status";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export function AgentPage({
  agentId,
  name,
  avatar,
  status,
  view,
  settingsOpen,
  onViewChange,
  onOpenSettings,
  messages,
  work,
  settings,
}: {
  agentId: string;
  name: string;
  avatar: AgentAvatarCode;
  status?: AgentStatusView;
  view: AgentView;
  settingsOpen: boolean;
  onViewChange: (view: AgentView) => void;
  onOpenSettings: () => void;
  messages: ReactNode;
  work: ReactNode;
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
      onOpenSettings={onOpenSettings}
      messages={messages}
      work={work}
      settings={settings}
    />
  );
}
