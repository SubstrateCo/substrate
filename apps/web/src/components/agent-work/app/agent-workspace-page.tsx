import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration, AgentRunSettings } from "@substrate/contracts/agents";
import type { marketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";

import { AgentActivity } from "./activity/agent-activity";
import { AgentConversationLinks, AgentMessages } from "./agent-page/agent-messages";
import { AgentPage } from "./agent-page/agent-page-view";
import { Routines } from "@/components/agent-work/routines/routines";
import { Subscriptions } from "@/components/agent-work/subscriptions/subscriptions";
import { AgentSettings } from "@/components/agents/settings/agent-settings";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { PageBody } from "@/components/layout/page-layout";
import type { AgentSettingsPage, AgentView } from "@/lib/agent-work/agent-sections";
import { agentLink } from "@/lib/navigation/record-links";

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

export function AgentWorkspacePage({
  agent,
  organizationId,
  runSettings,
  status,
  view,
  settings,
  messageId,
  turnId,
  itemId,
  routineId,
  routineRevision,
  draft,
  subscriptionId,
  onNavigate,
  onViewChange,
  onSettingsChange,
  onTranscript,
  onDeleted,
}: {
  agent: AgentConfiguration;
  organizationId: string;
  runSettings?: AgentRunSettings;
  status?: AgentStatusView;
  view: AgentView;
  settings?: AgentSettingsPage;
  messageId?: string;
  turnId?: string;
  itemId?: string;
  routineId?: string;
  routineRevision?: number;
  draft?: ReturnType<typeof marketplaceRoutineDraft>;
  subscriptionId?: string;
  onNavigate: (target: AgentWorkspaceTarget) => void;
  onViewChange: (view: AgentView) => void;
  onSettingsChange: (page?: AgentSettingsPage) => void;
  onTranscript: (turnId: string) => void;
  onDeleted: () => void;
}) {
  const homeDevice = runSettings?.homeDevice ?? null;
  return (
    <AgentPage
      agentId={agent.id}
      name={agent.name}
      avatar={agent.avatar}
      enabled={agent.enabled}
      status={status}
      view={view}
      settingsOpen={!!settings}
      onViewChange={onViewChange}
      onOpenSettings={() => onSettingsChange("overview")}
      messages={
        <AgentMessages
          agentId={agent.id}
          name={agent.name}
          enabled={agent.enabled}
          messageId={messageId}
          turnId={turnId}
          onNavigate={(target) =>
            onNavigate({ agentId: agent.id, view: "messages", settings, ...target })
          }
          onSettings={() => onSettingsChange("running")}
        />
      }
      messageActions={
        <AgentConversationLinks
          agentId={agent.id}
          onMessage={(id) =>
            onNavigate({ agentId: agent.id, view: "messages", settings, messageId: id })
          }
        />
      }
      work={
        <AgentActivity
          agentId={agent.id}
          name={agent.name}
          status={status}
          selectedTurnId={turnId}
          selectedItemId={itemId}
          onSelectQueue={(id) => onNavigate({ agentId: agent.id, view: "work", itemId: id })}
          onSelectTurn={(id) => onNavigate({ agentId: agent.id, view: "work", turnId: id })}
          onClearSelection={() => {
            if (turnId || itemId) onNavigate({ agentId: agent.id, view: "work" });
          }}
          onTranscript={onTranscript}
          onMessage={() => onViewChange("messages")}
          notes={
            <AgentMemory agentId={agent.id} homeDevice={homeDevice} scope={{ kind: "notes" }} />
          }
        />
      }
      routines={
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
      }
      subscriptions={
        <PageBody width="reading">
          <Subscriptions
            agentId={agent.id}
            name={agent.name}
            selectedId={subscriptionId}
            homeDevice={homeDevice}
          />
        </PageBody>
      }
      profile={
        <PageBody width="reading">
          <AgentMemory agentId={agent.id} homeDevice={homeDevice} scope={{ kind: "profile" }} />
        </PageBody>
      }
      settings={
        settings && (
          <AgentSettings
            agent={agent}
            runSettings={runSettings}
            page={settings}
            pageLink={(page) =>
              agentLink(organizationId, agent.id, {
                view,
                messageId,
                turnId,
                itemId,
                settings: page,
              })
            }
            onDeleted={onDeleted}
          />
        )
      }
    />
  );
}
