import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration, AgentRunSettings } from "@substrate/contracts/agents";
import { marketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";
import { agentDirectMessage } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { AgentHeaderStatus } from "../agent-header-status";
import { Routines } from "../routines/routines";
import { Subscriptions } from "../subscriptions/subscriptions";
import { WorkIndicator } from "../work-ui";
import { AgentActivity } from "./activity/agent-activity";
import { AgentConversationLinks, AgentMessages } from "./agent-page/agent-messages";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { AgentSettings } from "@/components/agents/settings/agent-settings";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { OptionSelect } from "@/components/forms/option-select";
import { PageBody, PageTabBar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import type { AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";
import { agentHeaderStatus } from "@/lib/agent-work/status";
import { agentLink } from "@/lib/navigation/record-links";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export type AgentWorkspaceTarget = {
  agentId?: string;
  turnId?: string;
  itemId?: string;
  attentionId?: string;
  messageId?: string;
  view?: AgentView;
  settings?: AgentSettingsPage;
  routineDraft?: string;
};

export type AgentWorkspaceRoute = {
  routineId?: string;
  subscriptionId?: string;
  routineRevision?: number;
  routineDraft?: string;
  turnId?: string;
  itemId?: string;
  messageId?: string;
  view: AgentView;
  settings?: AgentSettingsPage;
};

const viewOptions = [
  { value: "messages", label: "Messages" },
  { value: "work", label: "Work" },
  { value: "routines", label: "Routines" },
  { value: "subscriptions", label: "Subscriptions" },
  { value: "profile", label: "Profile" },
  { value: "settings", label: "Settings" },
] as const satisfies readonly { value: AgentView | "settings"; label: string }[];

export function AgentWorkspacePage({
  agent,
  runSettings,
  status,
  route,
  onNavigate,
  onViewChange,
  onSettingsChange,
  onTranscript,
  onDeleted,
}: {
  agent: AgentConfiguration;
  runSettings?: AgentRunSettings;
  status?: AgentStatusView;
  route: AgentWorkspaceRoute;
  onNavigate: (target: AgentWorkspaceTarget) => void;
  onViewChange: (view: AgentView) => void;
  onSettingsChange: (page?: AgentSettingsPage) => void;
  onTranscript: (turnId: string) => void;
  onDeleted: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const { view, settings, messageId, turnId, itemId, routineId, routineRevision, subscriptionId } =
    route;
  const draft = route.routineDraft ? marketplaceRoutineDraft(route.routineDraft) : undefined;
  const conversations = useQuery(conversationsQueryOptions(organizationId)).data ?? [];
  const header = agentHeaderStatus(
    status,
    agentDirectMessage(conversations, agent.id)?.id,
    agent.enabled,
  );
  const desktop = useMinWidth("md");
  const homeDevice = runSettings?.homeDevice ?? null;
  const selectedView = settings ? "settings" : view;
  const changeView = (next: AgentView | "settings") => {
    if (next === "settings") onSettingsChange("overview");
    else onViewChange(next);
  };

  let body: ReactNode;
  if (settings)
    body = (
      <AgentSettings
        agent={agent}
        runSettings={runSettings}
        page={settings}
        pageLink={(page) =>
          agentLink(organizationId, agent.id, { view, messageId, turnId, itemId, settings: page })
        }
        onDeleted={onDeleted}
      />
    );
  else if (view === "messages")
    body = (
      <AgentMessages
        agentId={agent.id}
        name={agent.name}
        enabled={agent.enabled}
        messageId={messageId}
        turnId={turnId}
        onNavigate={(target) => onNavigate({ agentId: agent.id, view: "messages", ...target })}
        onSettings={() => onSettingsChange("running")}
      />
    );
  else if (view === "work")
    body = (
      <AgentActivity
        agentId={agent.id}
        name={agent.name}
        status={status}
        selectedTurnId={turnId}
        selectedItemId={itemId}
        onSelectQueue={(id) => onNavigate({ agentId: agent.id, view: "work", itemId: id })}
        onSelectTurn={(id) => onNavigate({ agentId: agent.id, view: "work", turnId: id })}
        onClearSelection={() =>
          (turnId || itemId) && onNavigate({ agentId: agent.id, view: "work" })
        }
        onTranscript={onTranscript}
        onMessage={() => onViewChange("messages")}
        notes={<AgentMemory agentId={agent.id} homeDevice={homeDevice} scope={{ kind: "notes" }} />}
      />
    );
  else if (view === "routines")
    body = (
      <PageBody width={routineId ? "reading" : "full"}>
        <Routines
          agentId={agent.id}
          name={agent.name}
          templates={draft && [draft]}
          selectedId={routineId}
          selectedRevision={routineRevision}
          homeDevice={homeDevice}
          onShowAllRoutines={() => onNavigate({ agentId: agent.id, view: "routines" })}
        />
      </PageBody>
    );
  else if (view === "subscriptions")
    body = (
      <PageBody width="reading">
        <Subscriptions
          agentId={agent.id}
          name={agent.name}
          selectedId={subscriptionId}
          homeDevice={homeDevice}
        />
      </PageBody>
    );
  else
    body = (
      <PageBody width="reading">
        <AgentMemory agentId={agent.id} homeDevice={homeDevice} scope={{ kind: "profile" }} />
      </PageBody>
    );

  return (
    <section
      aria-label="Agent"
      className="group/agent flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
    >
      <div className="shrink-0 max-md:group-has-[[data-slot=page-aside]]/agent:hidden">
        <PageHeader
          variant="pane"
          bordered
          leading={<PageMobileBackButton label="Back to agents" />}
          title={
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-md:flex-col max-md:flex-nowrap max-md:items-start max-md:gap-y-0">
              <span className="max-w-full truncate">{agent.name}</span>
              {header && (
                <AgentHeaderStatus
                  status={header}
                  conversations={conversations}
                  agentId={agent.id}
                  quota={status?.quota}
                />
              )}
            </span>
          }
          icon={
            <span className="relative inline-flex shrink-0">
              <AgentAvatarView
                avatar={agent.avatar}
                size={desktop ? "md" : "sm"}
                mood={header?.mood ?? undefined}
                ambient="lively"
                interactive
              />
              {header && <WorkIndicator tone={header.tone} />}
            </span>
          }
          actions={
            (!desktop || (!settings && view === "messages")) && (
              <>
                {!desktop && (
                  <OptionSelect
                    value={selectedView}
                    options={viewOptions}
                    onChange={changeView}
                    trigger={{
                      "aria-label": "Agent view",
                      variant: "ghost",
                      touchTarget: "medium",
                    }}
                    content={{ position: "popper", align: "end", touchTarget: "medium" }}
                  />
                )}
                {!settings && view === "messages" && (
                  <AgentConversationLinks
                    agentId={agent.id}
                    onMessage={(id) =>
                      onNavigate({ agentId: agent.id, view: "messages", messageId: id })
                    }
                  />
                )}
              </>
            )
          }
        />
        {desktop ? (
          <Tabs
            value={selectedView}
            onValueChange={(next) => {
              const option = viewOptions.find((candidate) => candidate.value === next);
              if (option) changeView(option.value);
            }}
            variant="line"
            listLayout="fill"
          >
            <PageTabBar>
              <TabsList aria-label="Agent view">
                {viewOptions.map((option) => (
                  <TabsTrigger key={option.value} value={option.value}>
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </PageTabBar>
          </Tabs>
        ) : null}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{body}</div>
    </section>
  );
}
