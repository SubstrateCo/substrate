import type { AgentStatusView } from "@substrate/contracts/agent-work";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { AgentView } from "@/lib/agent-work/agent-sections";
import { agentHeaderStatus, type AgentHeaderStatus } from "@/lib/agent-work/status";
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
  messageActions,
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
  /** Actions for the messages view that phones show in the agent's header. */
  messageActions: ReactNode;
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
  const desktop = useMediaQuery("(min-width: 768px)");
  const current = settingsOpen ? "settings" : view;
  const changeView = (next: string) => {
    const option = viewOptions.find((candidate) => candidate.value === next);
    if (option?.value === "settings") onOpenSettings();
    else if (option) onViewChange(option.value);
  };
  let body = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{work}</div>;
  if (settingsOpen) body = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{settings}</div>;
  else if (view === "messages")
    body = <div className="flex min-h-0 flex-1 flex-col">{messages}</div>;
  const mobileActions = !settingsOpen && view === "messages" && messageActions;
  const pageHeader = (
    <PageHeader
      variant="pane"
      bordered={desktop}
      leading={<MobileBackButton label="Back to agents" />}
      // Phones stack the name over its status at one fixed height, so no name or status moves the
      // tabs. The name stays beside the back button, and any action sits at the far end.
      className={cn(
        "max-md:h-14 max-md:justify-start",
        mobileActions && "max-md:[&>:last-child]:ml-auto",
      )}
      title={
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-md:flex-col max-md:flex-nowrap max-md:items-start max-md:gap-y-0">
          <span className="max-w-full truncate">{name}</span>
          {header && (
            <span className="flex max-w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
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
        desktop ? (
          <SegmentedControl
            aria-label="Agent view"
            value={current}
            options={viewOptions}
            onValueChange={changeView}
          />
        ) : (
          mobileActions
        )
      }
    />
  );
  return (
    <section aria-label="Agent" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      {desktop ? (
        pageHeader
      ) : (
        // Phones give the views their own full-width row under the name, as the Inbox does.
        <div className="shrink-0 border-b">
          {pageHeader}
          <Tabs value={current} onValueChange={changeView} className="mx-4">
            <TabsList variant="line" aria-label="Agent view" className="w-full">
              {viewOptions.map((option) => (
                <TabsTrigger key={option.value} value={option.value}>
                  {option.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      {body}
    </section>
  );
}
