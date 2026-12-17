import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { AgentHeaderStatus } from "../../agent-header-status";
import { WorkIndicator } from "../../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { AgentView } from "@/lib/agent-work/agent-sections";
import { agentHeaderStatus } from "@/lib/agent-work/status";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { cn } from "cn";

const viewOptions = [
  { value: "messages", label: "Messages" },
  { value: "work", label: "Work" },
  { value: "routines", label: "Routines" },
  { value: "subscriptions", label: "Subscriptions" },
  { value: "profile", label: "Profile" },
  { value: "settings", label: "Settings" },
] as const satisfies readonly { value: AgentView | "settings"; label: string }[];

export function AgentPage({
  agentId,
  enabled,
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
  routines,
  subscriptions,
  profile,
  settings,
}: {
  agentId: string;
  enabled: boolean;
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
  routines: ReactNode;
  subscriptions: ReactNode;
  profile: ReactNode;
  /** The agent's settings, shown in place of messages or work while open. */
  settings: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const conversations = useQuery(conversationsQueryOptions(organizationId)).data ?? [];
  const header = agentHeaderStatus(status, agentDirectMessage(conversations, agentId)?.id, enabled);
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
  else if (view !== "work")
    body = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {{ routines, subscriptions, profile }[view]}
      </div>
    );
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
            <AgentHeaderStatus
              status={header}
              conversations={conversations}
              agentId={agentId}
              quota={status?.quota}
            />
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
      actions={mobileActions}
    />
  );
  return (
    <section aria-label="Agent" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <div className="shrink-0 border-b">
        {pageHeader}
        <div className="mx-4 overflow-x-auto">
          <Tabs value={current} onValueChange={changeView}>
            <div className="grid min-h-12 w-max min-w-full md:min-w-0">
              <TabsList variant="line" aria-label="Agent view" layout="fill">
                {viewOptions.map((option) => (
                  <TabsTrigger key={option.value} value={option.value}>
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
        </div>
      </div>
      {body}
    </section>
  );
}
