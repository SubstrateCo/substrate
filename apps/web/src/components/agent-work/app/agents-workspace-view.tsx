import { needsYouCount } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";

import { Suspense, useRef, useState, type ReactNode } from "react";

import { ActivityTurnTranscript } from "../transcript/turn-transcript";
import {
  AgentWorkspacePage,
  type AgentWorkspaceRoute,
  type AgentWorkspaceTarget,
} from "./agent-workspace-page";
import { AgentsWorkspaceSidebar } from "./agents-workspace-sidebar";
import { NeedsYou } from "./needs-you/needs-you";
import { RoutinesOverview } from "./routines-overview";
import { AgentMarketplace } from "@/components/agents/marketplace/marketplace";
import { ConnectionsManager } from "@/components/agents/mcp/connection-catalogs";
import { NewAgentDialog } from "@/components/agents/new-agent-dialog";
import { AssistantPage } from "@/components/external-assistants/assistant-page";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { LazyAgentUsagePage } from "@/components/workspace/lazy-surfaces";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import type { AgentSection, AgentSettingsPage } from "@/lib/agent-work/agent-sections";
import { agentLink, assistantLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Bot, Plus, Unlink } from "lucide-react";

export function AgentsWorkspace(
  props: AgentWorkspaceRoute & {
    agentId?: string;
    assistantId?: string;
    attentionId?: string;
    agentFilter?: string;
    section?: AgentSection;
  },
) {
  const { agentId, assistantId, attentionId, agentFilter, view, settings, section } = props;
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/agents" });
  const dismiss = usePanelReturn();
  const [creating, setCreating] = useState(false);
  const [transcript, setTranscript] = useState<{ agentId: string; turnId: string }>();
  const newAgentButton = useRef<HTMLButtonElement>(null);
  const focusAfterRender = useFocusAfterRender();
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const catalogState = resourceState(catalog);
  const realtimeLive = useRealtimeLive(organizationId);
  const statuses = useQuery(agentStatusOptions(userId, organizationId, realtimeLive));
  const status = (id: string) => statuses.data?.find((entry) => entry.userAgentId === id);
  const listed = catalogState.data?.agents ?? [];
  const agents = listed.filter((agent) => agent.kind === "harness");
  const assistants = listed.filter((agent) => agent.kind === "external");
  const retryCatalog = () => void catalog.refetch();
  const selected = agents.find((agent) => agent.id === agentId);
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const needingAgents = useNeedsYouAgents(needsYou.data, statuses);
  const desktop = useMinWidth("md");
  const go = ({ agentId: id, ...target }: AgentWorkspaceTarget) =>
    void navigate(agentLink(organizationId, id, target));
  const goNeedsYou = (target: { attentionId?: string; section?: "needs-you" }) => {
    const link = agentLink(organizationId, undefined, target);
    void navigate({
      ...link,
      search: (previous) => ({ ...link.search, agentFilter: previous.agentFilter }),
    });
  };
  const changeSettings = (page?: AgentSettingsPage) => {
    if (!page) return dismiss({ settings: undefined });
    void navigate({
      to: "/agents",
      search: (previous) => ({ ...previous, settings: page }),
      resetScroll: false,
    });
  };
  const onDeleted = () => {
    go({});
    focusAfterRender(() => newAgentButton.current);
  };
  const assistantSelected = !!assistantId && !agentId;
  const selectedSection =
    agentId || assistantSelected ? undefined : (section ?? (attentionId ? "needs-you" : undefined));
  let content: ReactNode;
  if (agentId && assistants.some((assistant) => assistant.id === agentId))
    content = <Navigate {...assistantLink(organizationId, agentId)} replace />;
  else if (assistantSelected)
    content = (
      <AssistantPage
        key={assistantId}
        assistantId={assistantId}
        onDeleted={onDeleted}
        route={props}
      />
    );
  else if (selectedSection === "connections") content = <ConnectionsManager key={organizationId} />;
  else if (selectedSection === "usage")
    content = (
      <Suspense fallback={<PaneState label="Loading usage" />}>
        <LazyAgentUsagePage
          key={`${userId}:${organizationId}:${agentFilter ?? "all"}`}
          agents={agents}
          initialAgentId={agentFilter}
          limits={{
            catalog: catalogState.status,
            statuses: resourceState(statuses),
            refreshing: statuses.isFetching || catalog.isFetching,
            onRefresh: () => {
              if (catalogState.error) retryCatalog();
              void statuses.refetch({ cancelRefetch: false });
            },
          }}
        />
      </Suspense>
    );
  else if (selectedSection === "marketplace")
    content = (
      <AgentMarketplace
        key={organizationId}
        agents={agents}
        onOpenAgent={(id) => go({ agentId: id, settings: "skills" })}
        onUseRoutineDraft={(id, next) => go({ agentId: id, view: "routines", routineDraft: next })}
      />
    );
  else if (selectedSection === "routines")
    content = (
      <RoutinesOverview
        agents={agents}
        catalog={catalogState}
        onRetryCatalog={retryCatalog}
        onSelect={(id, target) => go({ agentId: id, view: "work", ...target })}
        onManage={(id) => go({ agentId: id, view: "routines" })}
      />
    );
  else if (!agentId)
    content =
      catalogState.status === "ready" && !listed.length ? (
        <PageBody width="reading">
          <div className="md:hidden">
            <PageMobileBackButton label="Back to agents" />
          </div>
          <ContentNotice
            icon={Bot}
            title="Create your first agent"
            description="Get help with your work. Create an agent, then connect it to a desktop to get started."
            action={
              <Button type="button" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
                Create agent
              </Button>
            }
          />
        </PageBody>
      ) : (
        <NeedsYou
          agentAvatars={listed}
          selectedId={attentionId}
          onSelect={(id) => goNeedsYou({ attentionId: id })}
          onBack={() => goNeedsYou({ section: "needs-you" })}
        />
      );
  else if (selected)
    content = (
      <AgentWorkspacePage
        key={selected.id}
        agent={selected}
        runSettings={catalogState.data?.runSettings.find((item) => item.agentId === agentId)}
        status={status(selected.id)}
        route={props}
        onNavigate={go}
        onViewChange={(next) =>
          settings && next === view ? changeSettings() : go({ agentId: selected.id, view: next })
        }
        onSettingsChange={changeSettings}
        onTranscript={(id) => setTranscript({ agentId: selected.id, turnId: id })}
        onDeleted={onDeleted}
      />
    );
  else if (catalogState.status === "loading") content = <PaneState label="Loading agent" />;
  else if (catalogState.status === "unavailable" || catalogState.status === "ready")
    content = (
      <ContentNotice
        icon={Unlink}
        title="Agent unavailable"
        description="This agent may have been deleted or you may no longer have access."
      />
    );
  else
    content = (
      <PaneState label="Couldn’t load agent" error={catalogState.error} onRetry={retryCatalog} />
    );
  return (
    <>
      <PageLayout
        id="agents"
        mobileNavigation
        aria-label="Agents"
        mobileView={agentId || assistantSelected || selectedSection ? "content" : "sidebar"}
        onMobileBack={() => go({})}
      >
        <AgentsWorkspaceSidebar
          agentId={agentId}
          assistantId={assistantSelected ? assistantId : undefined}
          assistants={assistants}
          agents={agents}
          catalog={catalogState}
          status={status}
          selectedSection={
            selectedSection ?? (!agentId && !assistantSelected && desktop ? "needs-you" : undefined)
          }
          pendingCount={needsYouCount(needsYou.data, needingAgents)}
          newAgentButton={newAgentButton}
          onCreate={() => setCreating(true)}
          onRetry={retryCatalog}
        />
        <PageContent>{content}</PageContent>
        {view === "work" && selected && transcript?.agentId === selected.id && (
          <ActivityTurnTranscript
            key={transcript.turnId}
            agentId={selected.id}
            agentName={selected.name}
            device={status(selected.id)?.device?.name}
            turnId={transcript.turnId}
            onClose={() => setTranscript(undefined)}
          />
        )}
      </PageLayout>
      {creating && (
        <NewAgentDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            go({ agentId: id });
          }}
          onAssistantDone={(assistant) => {
            setCreating(false);
            void navigate(assistantLink(organizationId, assistant.id));
          }}
        />
      )}
    </>
  );
}
