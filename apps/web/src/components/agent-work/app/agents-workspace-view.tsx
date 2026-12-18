import { needsYouCount } from "@substrate/contracts/agent-work";
import { marketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";

import { useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { ActivityTurnTranscript } from "../transcript/turn-transcript";
import { AgentWorkspacePage, type AgentWorkspaceTarget } from "./agent-workspace-page";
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
import { PageContent, PageBody, PageLayout } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import type { AgentSection, AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";
import { agentLink, assistantLink, messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Bot, Plus, Unlink } from "lucide-react";

function FirstAgent({ onCreate }: { onCreate: () => void }) {
  return (
    <PageBody width="reading">
      <div>
        <PageMobileBackButton label="Back to agents" />
      </div>
      <div className="m-auto grid w-full justify-items-start gap-5">
        <span className="grid size-11 place-items-center rounded-lg bg-muted text-foreground">
          <Bot aria-hidden="true" className="size-5" />
        </span>
        <PageHeader
          title="Create your first agent"
          description="An agent works for you in Substrate. It answers your messages, helps in conversations you add it to, and runs routines on a schedule. Anything beyond a reply waits for your approval."
        />
        <Button type="button" onClick={onCreate}>
          <Plus aria-hidden="true" />
          New agent
        </Button>
      </div>
    </PageBody>
  );
}

export function AgentsWorkspace({
  agentId,
  assistantId,
  routineId,
  subscriptionId,
  routineRevision,
  routineDraft,
  turnId,
  itemId,
  attentionId,
  messageId,
  view,
  settings,
  section,
}: {
  agentId?: string;
  /** An external assistant's settings. */
  assistantId?: string;
  routineId?: string;
  subscriptionId?: string;
  routineRevision?: number;
  routineDraft?: string;
  turnId?: string;
  itemId?: string;
  attentionId?: string;
  messageId?: string;
  view: AgentView;
  settings?: AgentSettingsPage;
  section?: AgentSection;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/agents" });
  const dismiss = usePanelReturn();
  const [creating, setCreating] = useState(false);
  const [transcript, setTranscript] = useState<{ agentId: string; turnId: string }>();
  const newAgentButton = useRef<HTMLButtonElement>(null);
  const focusAfterRender = useFocusAfterRender();
  // One list of the owner's agents of both kinds; the sidebar shows them in two groups.
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const catalogState = resourceState(catalog);
  const realtimeLive = useRealtimeLive(organizationId);
  const statuses = useQuery(agentStatusOptions(userId, organizationId, realtimeLive));
  const status = (id: string) => statuses.data?.find((entry) => entry.userAgentId === id);
  const listed = catalogState.data?.agents ?? [];
  const agents = listed.filter((agent) => agent.kind === "harness");
  const assistants = listed.filter((agent) => agent.kind === "external");
  const assistantAsAgent = !!agentId && assistants.some((assistant) => assistant.id === agentId);
  const retryCatalog = () => void catalog.refetch();
  const selected = agents.find((agent) => agent.id === agentId);
  const runSettings = catalogState.data?.runSettings.find((item) => item.agentId === agentId);
  const draft = routineDraft ? marketplaceRoutineDraft(routineDraft) : undefined;
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const needingAgents = useNeedsYouAgents(needsYou.data, statuses);
  const desktop = useMinWidth("md");
  const go = ({ agentId: id, ...target }: AgentWorkspaceTarget) =>
    void navigate(agentLink(organizationId, id, target));
  // The Needs you agent filter stays while the owner opens and closes items.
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
  const changeView = (next: AgentView) =>
    settings && next === view ? changeSettings() : go({ agentId: selected?.id, view: next });
  const onDeleted = () => {
    go({});
    focusAfterRender(() => newAgentButton.current);
  };
  const assistantSelected = !!assistantId && !agentId;
  const selectedSection =
    agentId || assistantSelected ? undefined : (section ?? (attentionId ? "needs-you" : undefined));
  const pendingCount = needsYouCount(needsYou.data, needingAgents);
  let content: ReactNode;
  if (assistantAsAgent) content = <Navigate {...assistantLink(organizationId, agentId)} replace />;
  else if (assistantSelected)
    content = (
      <AssistantPage
        key={assistantId}
        assistantId={assistantId}
        onDeleted={onDeleted}
        onOpenConversation={(conversationId) =>
          void navigate(messageLink(organizationId, conversationId))
        }
      />
    );
  else if (selectedSection === "connections")
    content = (
      <PageBody width="reading">
        <PageHeader
          leading={<PageMobileBackButton label="Back to agents" />}
          title="Connections"
          description="Set up a connection once, then choose which agents can use it in their settings."
        />
        <ConnectionsManager key={organizationId} />
      </PageBody>
    );
  else if (selectedSection === "marketplace")
    content = (
      <AgentMarketplace
        key={organizationId}
        agents={agents}
        onOpenAgent={(id) => go({ agentId: id, settings: "skills" })}
        onUseRoutineDraft={(id, draft) =>
          go({ agentId: id, view: "routines", routineDraft: draft })
        }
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
        <FirstAgent onCreate={() => setCreating(true)} />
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
        organizationId={organizationId}
        runSettings={runSettings}
        status={status(selected.id)}
        view={view}
        settings={settings}
        messageId={messageId}
        turnId={turnId}
        itemId={itemId}
        routineId={routineId}
        routineRevision={routineRevision}
        draft={draft}
        subscriptionId={subscriptionId}
        onNavigate={go}
        onViewChange={changeView}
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
          organizationId={organizationId}
          agentId={agentId}
          assistantId={assistantSelected ? assistantId : undefined}
          assistants={assistants}
          agents={agents}
          catalog={catalogState}
          status={status}
          desktop={desktop}
          selectedSection={
            selectedSection ?? (!agentId && !assistantSelected && desktop ? "needs-you" : undefined)
          }
          pendingCount={pendingCount}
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
          onAssistantDone={(assistant, conversationId) => {
            setCreating(false);
            if (conversationId) void navigate(messageLink(organizationId, conversationId));
            else void navigate(assistantLink(organizationId, assistant.id));
          }}
        />
      )}
    </>
  );
}
