import { needsYouCount } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { ActivityTurnTranscript } from "../transcript/turn-transcript";
import { WorkIndicator } from "../work-ui";
import { AgentActivity } from "./activity/agent-activity";
import { AgentConversationLinks, AgentMessages } from "./agent-page/agent-messages";
import { AgentPage } from "./agent-page/agent-page-view";
import { NeedsYou } from "./needs-you/needs-you";
import { RoutinesOverview } from "./routines-overview";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { AgentMarketplace } from "@/components/agents/marketplace/marketplace";
import { NewAgentDialog } from "@/components/agents/new-agent-dialog";
import { AgentSettings } from "@/components/agents/settings/agent-settings";
import { AssistantPage } from "@/components/external-assistants/assistant-page";
import { AssistantSidebarGroup } from "@/components/external-assistants/assistant-sidebar-group";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { toneFill } from "@/components/feedback/badges/tag-styles";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarGroupTitle,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";
import { agentStatus } from "@/lib/agent-work/status";
import { agentLink, assistantLink, messageLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState } from "@/lib/resource-state";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { Bot, Hand, Plus, Repeat, Store, Unlink } from "lucide-react";

type AgentsSearch = {
  agentId?: string;
  turnId?: string;
  itemId?: string;
  attentionId?: string;
  messageId?: string;
  view?: AgentView;
  settings?: AgentSettingsPage;
  routineDraft?: string;
};

function FirstAgent({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6">
      <div>
        <MobileBackButton label="Back to agents" />
      </div>
      <div className="m-auto grid w-full max-w-4xl justify-items-start gap-5">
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
    </div>
  );
}

export function AgentsWorkspace({
  agentId,
  assistantId,
  routineId,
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
  routineRevision?: number;
  routineDraft?: string;
  turnId?: string;
  itemId?: string;
  attentionId?: string;
  messageId?: string;
  view: AgentView;
  settings?: AgentSettingsPage;
  section?: "routines" | "needs-you" | "marketplace";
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
  const harnessAgents = listed.flatMap((agent) => (agent.kind === "harness" ? [agent] : []));
  const assistants = listed.flatMap((agent) => (agent.kind === "external" ? [agent] : []));
  const agents = harnessAgents.map((agent) => {
    const derived = status(agent.id);
    return {
      id: agent.id,
      name: agent.name,
      enabled: agent.enabled,
      avatar: agent.avatar,
      status: derived && agentStatus(derived),
    };
  });
  const retryCatalog = () => void catalog.refetch();
  const selected = agents.find((agent) => agent.id === agentId);
  // A link to an assistant as an agent, such as from a message author, opens its settings.
  const assistantAsAgent =
    !!agentId && !selected && assistants.some((assistant) => assistant.id === agentId);
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const needingAgents = useNeedsYouAgents(needsYou.data, statuses);
  const desktop = useMediaQuery("(min-width: 768px)");
  const go = ({ agentId: id, ...target }: AgentsSearch) =>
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
  const routinesSelected = section === "routines" && !agentId && !assistantSelected;
  const marketplaceSelected = section === "marketplace" && !agentId && !assistantSelected;
  const needsYouSelected = section === "needs-you" || !!attentionId;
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
  else if (marketplaceSelected)
    content = (
      <AgentMarketplace
        key={organizationId}
        agents={harnessAgents}
        onOpenAgent={(id) => go({ agentId: id, settings: "skills" })}
        onUseRoutineDraft={(id, draft) =>
          go({ agentId: id, settings: "routines", routineDraft: draft })
        }
      />
    );
  else if (routinesSelected)
    content = (
      <RoutinesOverview
        agents={agents}
        catalog={catalogState}
        onRetryCatalog={retryCatalog}
        onSelect={(id, target) => go({ agentId: id, view: "work", ...target })}
        onManage={(id) => go({ agentId: id, settings: "routines" })}
      />
    );
  else if (!agentId)
    content =
      catalogState.status === "ready" && !listed.length ? (
        <FirstAgent onCreate={() => setCreating(true)} />
      ) : (
        <NeedsYou
          agentAvatars={agents}
          selectedId={attentionId}
          onSelect={(id) => goNeedsYou({ attentionId: id })}
          onBack={() => goNeedsYou({ section: "needs-you" })}
        />
      );
  else if (selected)
    content = (
      <AgentPage
        key={selected.id}
        agentId={selected.id}
        name={selected.name}
        avatar={selected.avatar}
        status={status(selected.id)}
        view={view}
        settingsOpen={!!settings}
        onViewChange={changeView}
        onOpenSettings={() => changeSettings("overview")}
        messages={
          <AgentMessages
            agentId={selected.id}
            name={selected.name}
            enabled={selected.enabled}
            messageId={messageId}
            turnId={turnId}
            onNavigate={(target) =>
              go({ agentId: selected.id, view: "messages", settings, ...target })
            }
            onSettings={() => changeSettings("running")}
          />
        }
        messageActions={
          <AgentConversationLinks
            agentId={selected.id}
            onMessage={(id) =>
              go({ agentId: selected.id, view: "messages", settings, messageId: id })
            }
          />
        }
        work={
          <AgentActivity
            agentId={selected.id}
            name={selected.name}
            status={status(selected.id)}
            selectedTurnId={turnId}
            selectedItemId={itemId}
            onSelectQueue={(id) => go({ agentId: selected.id, view: "work", itemId: id })}
            onSelectTurn={(id) => go({ agentId: selected.id, view: "work", turnId: id })}
            onClearSelection={() => {
              if (turnId || itemId) go({ agentId: selected.id, view: "work" });
            }}
            onTranscript={(id) => setTranscript({ agentId: selected.id, turnId: id })}
            onMessage={() => changeView("messages")}
          />
        }
        settings={
          settings && (
            <AgentSettings
              agentId={selected.id}
              page={settings}
              pageLink={(page) =>
                agentLink(organizationId, selected.id, {
                  view,
                  messageId,
                  turnId,
                  itemId,
                  settings: page,
                })
              }
              routineId={routineId}
              routineRevision={routineRevision}
              routineDraft={routineDraft}
              onShowAllRoutines={() =>
                void navigate({
                  to: "/agents",
                  search: (previous) => ({
                    ...previous,
                    routineId: undefined,
                    routineRevision: undefined,
                  }),
                })
              }
              onDeleted={onDeleted}
            />
          )
        }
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
  const routines = (
    <Button
      asChild
      variant="sidebar"
      size={desktop ? "default" : "selection"}
      aria-current={routinesSelected ? "page" : undefined}
      className="w-full justify-start"
    >
      <Link
        {...agentLink(organizationId, undefined, { section: "routines" })}
        activeOptions={{ explicitUndefined: true }}
      >
        <Repeat aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">Routines</span>
      </Link>
    </Button>
  );
  return (
    <>
      <PageLayout
        id="agents"
        aria-label="Agents"
        mobileView={
          agentId ||
          routinesSelected ||
          needsYouSelected ||
          marketplaceSelected ||
          assistantSelected
            ? "content"
            : "sidebar"
        }
        onMobileBack={() => go({})}
      >
        <PageSidebar aria-label="Agents">
          <PageSidebarHeader
            title="Agents"
            actions={
              <IconAction label="New agent" ref={newAgentButton} onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
              </IconAction>
            }
          />
          <PageSidebarContent>
            <nav aria-label="Agent views" className="grid min-w-0 grid-cols-1 gap-0.5">
              <Button
                asChild
                variant="sidebar"
                size={desktop ? "default" : "selection"}
                aria-current={
                  !agentId &&
                  !routinesSelected &&
                  !marketplaceSelected &&
                  !assistantSelected &&
                  (desktop || needsYouSelected)
                    ? "page"
                    : undefined
                }
                className="w-full justify-start"
              >
                <Link
                  {...agentLink(organizationId, undefined, { section: "needs-you" })}
                  activeOptions={{ explicitUndefined: true }}
                >
                  <Hand aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-left">Needs you</span>
                  {pendingCount > 0 && (
                    <span
                      className={cn(
                        "ml-auto shrink-0 rounded-full px-1.5 text-xs font-medium text-warning-text tabular-nums",
                        toneFill.warning,
                      )}
                    >
                      <span className="sr-only">, </span>
                      {pendingCount}
                    </span>
                  )}
                </Link>
              </Button>
              {desktop && routines}
              <Button
                asChild
                variant="sidebar"
                size={desktop ? "default" : "selection"}
                aria-current={marketplaceSelected ? "page" : undefined}
                className="w-full justify-start"
              >
                <Link {...agentLink(organizationId, undefined, { section: "marketplace" })}>
                  <Store aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-left">Marketplace</span>
                </Link>
              </Button>
            </nav>
            <section
              aria-label="Your agents"
              aria-busy={catalogState.status === "loading"}
              className="grid min-w-0 grid-cols-1 gap-0.5"
            >
              <PageSidebarGroupTitle>Your agents</PageSidebarGroupTitle>
              <ListBody
                phase={listPhase({
                  items: agents,
                  loading: catalogState.status === "loading",
                  error: catalogState.error,
                })}
                loading={<LoadingState label="Loading agents" variant="compact" />}
                error={
                  <div className="px-2">
                    <ErrorState
                      variant="inline"
                      title={
                        catalogState.status === "unavailable"
                          ? "Agents unavailable"
                          : "Couldn’t load agents"
                      }
                      onRetry={catalogState.status === "unavailable" ? undefined : retryCatalog}
                    />
                  </div>
                }
                empty={
                  <div className="px-2">
                    <ContentNotice variant="inline" align="start" title="No agents yet" />
                  </div>
                }
              >
                {(rows) =>
                  rows.map((agent) => (
                    <Button
                      key={agent.id}
                      asChild
                      variant="sidebar"
                      size={desktop ? "default" : "selection"}
                      aria-current={agent.id === agentId ? "page" : undefined}
                      className="w-full justify-start"
                    >
                      <Link {...agentLink(organizationId, agent.id)}>
                        <span className="relative grid size-6 shrink-0 place-items-center">
                          <AgentAvatarView avatar={agent.avatar} />
                          {agent.status && (
                            <WorkIndicator
                              tone={agent.status.tone}
                              label={agent.status.label}
                              compact
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-left">{agent.name}</span>
                      </Link>
                    </Button>
                  ))
                }
              </ListBody>
            </section>
            <AssistantSidebarGroup
              organizationId={organizationId}
              catalog={{ ...catalogState, data: catalogState.data && { assistants } }}
              selectedId={assistantSelected ? assistantId : undefined}
              desktop={desktop}
              onRetry={retryCatalog}
            />
            {!desktop && routines}
          </PageSidebarContent>
        </PageSidebar>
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
