import {
  agentOptionalAppIds,
  type AgentConfiguration as AgentConfigurationView,
  type AgentOptionalAppId,
} from "@substrate/contracts/agents";
import { marketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";

import { useQuery } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";

import { useId } from "react";

import { AgentAppearance } from "./agent-appearance";
import { AgentMemory, MemoryLoading } from "./memory/agent-memory";
import { Routines } from "@/components/agent-work/routines/routines";
import { Subscriptions } from "@/components/agent-work/subscriptions/subscriptions";
import { WorkRowLoading } from "@/components/agent-work/work-ui";
import { AgentConfiguration } from "@/components/agents/device/agent-configuration";
import { ConfigurationListLoading } from "@/components/agents/device/configuration-page";
import { AgentForm } from "@/components/agents/editors/agent-form";
import {
  AgentRunSettings,
  AgentWorkingFolder,
  TriggersGroup,
} from "@/components/agents/run-settings/agent-run-settings";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageBody, SidebarNav } from "@/components/layout/page-layout";
import type { SidebarNavItem } from "@/components/layout/page-layout/sidebar-nav";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsList,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { SettingsSectionMenu } from "@/components/layout/settings-section-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  agentSettingsPageLabels,
  agentSettingsPages,
  type AgentSettingsPage,
} from "@/lib/agent-work/agent-sections";
import { savedAgentInput } from "@/lib/agents/saved-agent";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useAgentMutations } from "@/queries/agents/mutations";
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
import { toast } from "sonner";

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
  running:
    "Where it runs and which of your messages start its work. Its home desktop keeps each turn’s steps for 90 days after the turn ends.",
  routines: "Work it starts on a schedule.",
  subscriptions: "Record changes it listens for, and what it may do about them.",
  memory: "What it remembers about you and its work. Stored on its home desktop.",
  skills: "Substrate apps and the skills it can load when a task needs them.",
  mcps: "Services it can use through MCP. Connections stay on its desktop.",
};

const appCopy: Record<AgentOptionalAppId, { label: string; description: string }> = {
  tasks: { label: "Tasks", description: "Create, update and assign tasks and projects." },
  crm: { label: "CRM", description: "Work with accounts, deals and pipeline stages." },
};

function PageLoading({ page }: { page: AgentSettingsPage }) {
  switch (page) {
    case "overview":
      return (
        <div className="grid min-w-0 gap-4">
          <div className="grid gap-2">
            <span className="text-sm font-medium">Agent name</span>
            <Skeleton className="h-9 w-full" />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">Model</span>
            <Skeleton className="h-14 w-full" />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">Memory model</span>
            <Skeleton className="h-14 w-full" />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">Additional instructions (optional)</span>
            <Skeleton className="h-32 w-full" />
          </div>
        </div>
      );
    case "appearance":
      return <Skeleton className="h-40 w-full" />;
    case "memory":
      return <MemoryLoading />;
    case "running":
      return (
        <TriggersGroup>
          {["Activity", "Autonomy"].map((label) => (
            <SettingsRow key={label} label={label} control={<Skeleton className="h-5 w-9" />} />
          ))}
        </TriggersGroup>
      );
    case "routines":
    case "subscriptions":
      return (
        <SettingsList>
          <WorkRowLoading />
          <WorkRowLoading />
        </SettingsList>
      );
    case "skills":
    case "mcps":
      return <ConfigurationListLoading section={page} />;
  }
}

function AgentGeneralSettings({
  agent,
  onDeleted,
}: {
  agent: AgentConfigurationView;
  onDeleted: () => void;
}) {
  const { userId } = useWorkspaceScope();
  const { save, remove } = useAgentMutations(userId);
  const pending = save.isPending || remove.isPending;
  return (
    <div className="grid min-w-0 gap-6">
      <AgentForm
        key={agent.id}
        agent={agent}
        pending={pending}
        error={save.variables?.id === agent.id ? save.error : null}
        onResetError={() => save.reset()}
        onSave={(input, options) => save.mutate(input, { onSuccess: options.onSuccess })}
      />
      <DangerZoneCard
        title="Delete agent"
        actionLabel={`Delete ${agent.name}`}
        description="Its direct conversations are deleted. Messages in shared conversations stay. You can’t undo this."
        confirmTitle={`Delete ${agent.name}?`}
        confirmDescription="This deletes its direct conversations and all their messages in every workspace. Messages in shared conversations stay. This can’t be undone."
        pending={pending}
        error={remove.error}
        errorDescription="We couldn’t delete this agent. Try again."
        onReset={() => remove.reset()}
        onConfirm={(onDone) =>
          // The refetched catalog drops the agent and unmounts this view first, so
          // mutate's own callbacks would not run.
          void remove
            .mutateAsync(agent.id)
            .then(() => {
              toast.success("Agent deleted.");
              onDone();
              onDeleted();
            })
            .catch(() => {})
        }
      />
    </div>
  );
}

/** The optional Substrate apps the agent uses. It always keeps the core tools. */
function AgentApps({ agent }: { agent: AgentConfigurationView }) {
  const { userId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const { save } = useAgentMutations(userId);
  const id = useId();
  const shown = save.isPending && save.variables.id === agent.id ? save.variables : agent;
  const disabledApps = shown.disabledApps ?? [];
  const available = agentOptionalAppIds.filter((app) => apps.enabled(app));
  if (!available.length) return null;
  return (
    <SettingsSection
      title="Substrate apps"
      description="Each app adds its skill and tools. It can always reply, message and search."
    >
      <SettingsCard>
        <div className="min-w-0 divide-y">
          {available.map((app) => (
            <SettingsToggle
              key={app}
              label={appCopy[app].label}
              description={appCopy[app].description}
              id={`${id}-app-${app}`}
              checked={!disabledApps.includes(app)}
              disabled={save.isPending}
              onCheckedChange={(enabled) => {
                save.reset();
                save.mutate(
                  savedAgentInput(agent, {
                    disabledApps: enabled
                      ? agent.disabledApps.filter((disabled) => disabled !== app)
                      : [...agent.disabledApps, app],
                  }),
                );
              }}
            />
          ))}
        </div>
        <FormMessage
          error={save.variables?.id === agent.id ? save.error : null}
          errorDescription="We couldn’t save that change. Try again."
        />
      </SettingsCard>
    </SettingsSection>
  );
}

/**
 * Agent settings fill the agent's pane: sections on the left, the chosen one on the right.
 * Narrower panes use the same section menu as workspace settings.
 */
export function AgentSettings({
  agentId,
  page,
  pageLink,
  onDeleted,
  routineId,
  routineRevision,
  routineDraft,
  onShowAllRoutines,
}: {
  agentId: string;
  page: AgentSettingsPage;
  /** Where each settings page is. Links keep the rest of the location, such as an open thread. */
  pageLink: (page: AgentSettingsPage) => LinkProps;
  onDeleted: () => void;
  routineId?: string;
  routineRevision?: number;
  /** A marketplace routine draft to offer, as `<template ID>/<draft ID>`. */
  routineDraft?: string;
  onShowAllRoutines: () => void;
}) {
  const draft = routineDraft ? marketplaceRoutineDraft(routineDraft) : undefined;
  const { userId } = useWorkspaceScope();
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const agent = catalog.data?.agents.find((item) => item.id === agentId);
  const runSettings = catalog.data?.runSettings.find((item) => item.agentId === agentId);
  const nav: SidebarNavItem[] = agentSettingsPages.map((item) => ({
    key: item,
    label: agentSettingsPageLabels[item],
    icon: pageIcons[item],
    link: pageLink(item),
    current: item === page,
  }));
  function pageBody() {
    if (!agent && catalog.error)
      return (
        <ErrorState
          variant="compact"
          title="Couldn’t load agent settings"
          onRetry={() => void catalog.refetch()}
        />
      );
    if (!agent)
      return (
        <div role="status" aria-label="Loading agent settings">
          <div aria-hidden="true">
            <PageLoading page={page} />
          </div>
        </div>
      );
    const homeDevice = runSettings?.homeDevice ?? null;
    switch (page) {
      case "overview":
        return <AgentGeneralSettings agent={agent} onDeleted={onDeleted} />;
      case "appearance":
        return <AgentAppearance agent={agent} />;
      case "running":
        return (
          <div className="grid min-w-0 gap-6">
            {runSettings && (
              <AgentRunSettings key={agent.id} agent={agent} settings={runSettings} />
            )}
            <AgentWorkingFolder agent={agent} homeDevice={homeDevice} />
          </div>
        );
      case "routines":
        return (
          <Routines
            agentId={agent.id}
            name={agent.name}
            templates={draft && [draft]}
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
  return (
    <section
      aria-label="Agent settings"
      className="@container/settings flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl/settings:flex-row">
        {/* Padding lines the first section up with the page title, and the menu with the page. */}
        <div className="shrink-0 border-b bg-sidebar px-3 py-3 text-sidebar-foreground @3xl/settings:w-56 @3xl/settings:overflow-y-auto @3xl/settings:border-r @3xl/settings:border-b-0 @3xl/settings:py-6">
          <div className="@3xl/settings:hidden">
            <SettingsSectionMenu groups={[{ items: nav }]} />
          </div>
          <div className="hidden @3xl/settings:block">
            <SidebarNav label="Settings sections" items={nav} />
          </div>
        </div>
        <PageBody width={page === "routines" ? "full" : "reading"}>
          <SettingsPanel title={agentSettingsPageLabels[page]} description={pageDescriptions[page]}>
            {(page === "routines" || page === "subscriptions") && runSettings && (
              <div className="text-sm text-muted-foreground">
                {runSettings.homeDevice?.backgroundPaused && (
                  <p>
                    Background activity is paused on {runSettings.homeDevice.name}. Resume it in
                    Running.
                  </p>
                )}
                {runSettings.activity === "request" && (
                  <p>
                    On request holds automatic work. Choose Assigned work or Proactive in Running to
                    start it.
                  </p>
                )}
                {page === "subscriptions" && runSettings.activity !== "proactive" && (
                  <p>
                    Observation-only watches require Proactive. Changing a watch does not change
                    Activity.
                  </p>
                )}
              </div>
            )}
            {pageBody()}
          </SettingsPanel>
        </PageBody>
      </div>
    </section>
  );
}
