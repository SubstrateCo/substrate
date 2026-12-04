import { needsYouCount } from "@substrate/contracts/agent-work/needs-you";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { ActivityTurnTranscript } from "../transcript/activity-turn-transcript";
import { AgentActivity } from "./activity/agent-activity";
import { AgentMessages } from "./agent-page/agent-messages";
import { AgentPage } from "./agent-page/agent-page";
import { AgentsWorkspaceView } from "./agents-workspace-view";
import { FirstAgentView } from "./first-agent-view";
import { NeedsYou } from "./needs-you/needs-you";
import { RoutinesOverview } from "./routines-overview";
import { useWorkspaceAgents } from "./use-workspace-agents";
import { NewAgentDialog } from "@/components/agents/new-agent-dialog";
import { AgentSettings } from "@/components/agents/settings/agent-settings";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PaneState } from "@/components/feedback/states/pane-state";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";
import { agentLink } from "@/lib/navigation/record-links";
import type { ResourceState } from "@/lib/resource-state";
import { needsYouOptions } from "@/queries/agent-work/server";
import { Unlink } from "lucide-react";

type AgentsSearch = {
  agentId?: string;
  turnId?: string;
  itemId?: string;
  attentionId?: string;
  messageId?: string;
  view?: AgentView;
  settings?: AgentSettingsPage;
};

function MissingAgent({
  catalogState,
  onRetry,
}: {
  catalogState: ResourceState<unknown>;
  onRetry: () => void;
}) {
  if (catalogState.status === "loading") return <PaneState label="Loading agent" />;
  if (catalogState.status === "unavailable" || catalogState.status === "ready")
    return (
      <ContentNotice
        icon={Unlink}
        title="Agent unavailable"
        description="This agent may have been deleted or you may no longer have access."
      />
    );
  return <PaneState label="Couldn’t load agent" error={catalogState.error} onRetry={onRetry} />;
}

function AgentsContent({
  agentId,
  firstAgent,
  catalogState,
  onRetryCatalog,
  onCreate,
  needsYou,
  agent,
}: {
  agentId?: string;
  firstAgent: boolean;
  catalogState: ResourceState<unknown>;
  onRetryCatalog: () => void;
  onCreate: () => void;
  needsYou: ReactNode;
  agent: ReactNode;
}) {
  if (!agentId) return firstAgent ? <FirstAgentView onCreate={onCreate} /> : needsYou;
  return agent || <MissingAgent catalogState={catalogState} onRetry={onRetryCatalog} />;
}

export function AgentsWorkspace({
  agentId,
  routineId,
  routineRevision,
  turnId,
  itemId,
  attentionId,
  messageId,
  view,
  settings,
  section,
}: {
  agentId?: string;
  routineId?: string;
  routineRevision?: number;
  turnId?: string;
  itemId?: string;
  attentionId?: string;
  messageId?: string;
  view: AgentView;
  settings?: AgentSettingsPage;
  section?: "routines" | "needs-you";
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/agents" });
  const dismiss = usePanelReturn();
  const [creating, setCreating] = useState(false);
  const [transcript, setTranscript] = useState<{ agentId: string; turnId: string }>();
  const newAgentButton = useRef<HTMLButtonElement>(null);
  const focusAfterRender = useFocusAfterRender();
  const { catalogState, retryCatalog, agents, status, selected, firstAgent } = useWorkspaceAgents(
    userId,
    organizationId,
    agentId,
  );
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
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
  const routinesSelected = section === "routines" && !agentId;
  const content = routinesSelected ? (
    <RoutinesOverview
      agents={agents}
      catalog={catalogState}
      onRetryCatalog={retryCatalog}
      onSelect={(id, target) => go({ agentId: id, view: "work", ...target })}
      onManage={(id) => go({ agentId: id, settings: "routines" })}
    />
  ) : (
    <AgentsContent
      agentId={agentId}
      firstAgent={firstAgent}
      catalogState={catalogState}
      onRetryCatalog={retryCatalog}
      onCreate={() => setCreating(true)}
      needsYou={
        <NeedsYou
          agentAvatars={agents}
          selectedId={attentionId}
          onSelect={(id) => goNeedsYou({ attentionId: id })}
          onBack={() => goNeedsYou({ section: "needs-you" })}
        />
      }
      agent={
        selected && (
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
        )
      }
    />
  );
  return (
    <AgentsWorkspaceView
      agents={agents}
      catalog={catalogState}
      onRetryCatalog={retryCatalog}
      needsYouCount={needsYouCount(needsYou.data)}
      selectedAgentId={agentId}
      needsYouSelected={section === "needs-you" || !!attentionId}
      onMobileBack={() => go({})}
      routinesSelected={routinesSelected}
      routinesLink={agentLink(organizationId, undefined, { section: "routines" })}
      agentLink={(id) => agentLink(organizationId, id, id ? undefined : { section: "needs-you" })}
      onCreate={() => setCreating(true)}
      createButtonRef={newAgentButton}
      editor={
        creating && (
          <NewAgentDialog
            onClose={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false);
              go({ agentId: id });
            }}
          />
        )
      }
      content={content}
      aside={
        view === "work" &&
        selected &&
        transcript?.agentId === selected.id && (
          <ActivityTurnTranscript
            key={transcript.turnId}
            agentId={selected.id}
            agentName={selected.name}
            device={status(selected.id)?.device?.name}
            turnId={transcript.turnId}
            onClose={() => setTranscript(undefined)}
          />
        )
      }
    />
  );
}
