import type {
  AgentConfiguration as AgentConfigurationView,
  AgentRunSettings as AgentRunSettingsData,
} from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";

import { AgentAppearance } from "./agent-appearance";
import { AgentApps } from "./agent-apps";
import { AgentGeneralSettings } from "./agent-general-settings";
import { AgentSettingsLayout, type AgentSettingsNavItem } from "./agent-settings-layout";
import { AgentSettingsLoading } from "./agent-settings-loading";
import { AgentMemory } from "./memory/agent-memory";
import { Routines } from "@/components/agent-work/routines/routines";
import { Subscriptions } from "@/components/agent-work/subscriptions/subscriptions";
import { AgentConfiguration } from "@/components/agents/device/agent-configuration";
import { AgentRunSettings } from "@/components/agents/run-settings/agent-run-settings";
import { AgentWorkingFolder } from "@/components/agents/run-settings/agent-working-folder";
import { ErrorState } from "@/components/feedback/states/error-state";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  agentSettingsPageLabels,
  agentSettingsPages,
  type AgentSettingsPage,
} from "@/lib/agent-work/agent-sections";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import {
  BellRing,
  Brain,
  Blocks,
  CalendarClock,
  Palette,
  Power,
  Sparkles,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";

const pageIcons: Record<AgentSettingsPage, LucideIcon> = {
  overview: SlidersHorizontal,
  appearance: Palette,
  running: Power,
  routines: CalendarClock,
  subscriptions: BellRing,
  memory: Brain,
  skills: Sparkles,
  mcps: Blocks,
};

const pageDescriptions: Record<AgentSettingsPage, string> = {
  overview: "Its name, model and instructions.",
  appearance: "How it looks in messages, lists and pickers.",
  running: "Where it runs and which of your messages start its work.",
  routines: "Work it starts on a schedule.",
  subscriptions: "Record changes it listens for, and what it may do about them.",
  memory: "What it remembers about you and its work. Stored on its home desktop.",
  skills: "Substrate apps and the skills it can load when a task needs them.",
  mcps: "Services it can use through MCP. Connections stay on its desktop.",
};

export function AgentSettings({
  agentId,
  page,
  pageLink,
  onDeleted,
  routineId,
  routineRevision,
  onShowAllRoutines,
}: {
  agentId: string;
  page: AgentSettingsPage;
  /** Where each settings page is. Links keep the rest of the location, such as an open thread. */
  pageLink: (page: AgentSettingsPage) => LinkProps;
  onDeleted: () => void;
  routineId?: string;
  routineRevision?: number;
  onShowAllRoutines: () => void;
}) {
  const { userId } = useWorkspaceScope();
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const agent = catalog.data?.agents.find((item) => item.id === agentId);
  const runSettings = catalog.data?.runSettings.find((item) => item.agentId === agentId);
  const nav: AgentSettingsNavItem[] = agentSettingsPages.map((item) => ({
    key: item,
    label: agentSettingsPageLabels[item],
    icon: pageIcons[item],
    link: pageLink(item),
    current: item === page,
  }));
  return (
    <AgentSettingsLayout
      nav={nav}
      title={agentSettingsPageLabels[page]}
      description={pageDescriptions[page]}
    >
      <AgentSettingsPageBody
        agent={agent}
        runSettings={runSettings}
        error={catalog.error}
        onRetry={() => void catalog.refetch()}
        page={page}
        onDeleted={onDeleted}
        routineId={routineId}
        routineRevision={routineRevision}
        onShowAllRoutines={onShowAllRoutines}
      />
    </AgentSettingsLayout>
  );
}

function AgentSettingsPageBody({
  agent,
  runSettings,
  error,
  onRetry,
  page,
  onDeleted,
  routineId,
  routineRevision,
  onShowAllRoutines,
}: {
  agent: AgentConfigurationView | undefined;
  runSettings: AgentRunSettingsData | undefined;
  error: Error | null;
  onRetry: () => void;
  page: AgentSettingsPage;
  onDeleted: () => void;
  routineId?: string;
  routineRevision?: number;
  onShowAllRoutines: () => void;
}) {
  if (!agent && error)
    return <ErrorState variant="compact" title="Couldn’t load agent settings" onRetry={onRetry} />;
  if (!agent) return <AgentSettingsLoading page={page} />;
  const homeDevice = runSettings?.homeDevice ?? null;
  switch (page) {
    case "overview":
      return <AgentGeneralSettings agent={agent} onDeleted={onDeleted} />;
    case "appearance":
      return <AgentAppearance agent={agent} />;
    case "running":
      return (
        <div className="grid min-w-0 gap-6">
          {runSettings && <AgentRunSettings key={agent.id} agent={agent} settings={runSettings} />}
          <AgentWorkingFolder agent={agent} homeDevice={homeDevice} />
        </div>
      );
    case "routines":
      return (
        <Routines
          agentId={agent.id}
          name={agent.name}
          selectedId={routineId}
          selectedRevision={routineRevision}
          onShowAllRoutines={onShowAllRoutines}
        />
      );
    case "subscriptions":
      return <Subscriptions agentId={agent.id} name={agent.name} />;
    case "memory":
      return <AgentMemory key={agent.id} agentId={agent.id} homeDevice={homeDevice} />;
    case "skills":
      return (
        <div className="grid min-w-0 gap-6">
          <AgentApps agent={agent} />
          <AgentConfiguration
            key={`${agent.harness}/skills`}
            agentId={agent.id}
            harness={agent.harness}
            section="skills"
            homeDevice={homeDevice}
          />
        </div>
      );
    case "mcps":
      return (
        <AgentConfiguration
          key={`${agent.harness}/mcps`}
          agentId={agent.id}
          harness={agent.harness}
          section="mcps"
          homeDevice={homeDevice}
        />
      );
  }
}
