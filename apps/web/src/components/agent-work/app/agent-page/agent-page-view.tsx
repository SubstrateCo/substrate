import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentView } from "@substrate/contracts/agent-work/presentation/agent-sections";
import {
  agentHeaderStatus,
  type AgentHeaderStatus,
} from "@substrate/contracts/agent-work/presentation/status";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { WorkIndicator } from "../../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { cn } from "cn";
import { CircleAlert, MonitorOff } from "lucide-react";

const viewOptions = [
  { value: "messages", label: "Messages" },
  { value: "work", label: "Work" },
  { value: "settings", label: "Settings" },
] as const satisfies readonly { value: AgentView | "settings"; label: string }[];

function HeaderStatusIcon({ status }: { status: AgentHeaderStatus }) {
  if (status.mood) return null;
  if (status.tone === "attention")
    return <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />;
  return <MonitorOff aria-hidden="true" className="size-3.5 shrink-0" />;
}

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
  let body = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{work}</div>;
  if (settingsOpen) body = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{settings}</div>;
  else if (view === "messages")
    body = <div className="flex min-h-0 flex-1 flex-col">{messages}</div>;
  return (
    <section aria-label="Agent" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <PageHeader
        variant="pane"
        leading={<MobileBackButton label="Back to agents" />}
        className="max-md:h-auto max-md:flex-wrap"
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="truncate">{name}</span>
            {header && (
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <HeaderStatusIcon status={header} />
                <span className={cn("shrink-0", toneText[header.tone])}>{header.label}</span>
                {place && (
                  <span className="flex min-w-0 gap-1">
                    in
                    <Link
                      {...messageLink(organizationId, place.id)}
                      className="truncate font-medium text-foreground hover:underline"
                    >
                      {conversationTextLabel(place)}
                    </Link>
                  </span>
                )}
              </span>
            )}
          </span>
        }
        icon={
          <span className="relative inline-flex shrink-0">
            <AgentAvatarView
              avatar={avatar}
              size="md"
              mood={header?.mood ?? undefined}
              ambient="lively"
              interactive
            />
            {header && <WorkIndicator tone={header.tone} />}
          </span>
        }
        actions={
          <SegmentedControl
            aria-label="Agent view"
            value={settingsOpen ? "settings" : view}
            options={viewOptions}
            onValueChange={(next) => (next === "settings" ? onOpenSettings() : onViewChange(next))}
          />
        }
      />
      {body}
    </section>
  );
}
