import {
  agentOptionalAppIds,
  type AgentRunSettings as RunSettings,
  type AgentConfiguration as AgentConfigurationView,
  type AgentOptionalAppId,
} from "@substrate/contracts/agents";

import type { LinkProps } from "@tanstack/react-router";

import { useId } from "react";

import { AgentAppearance } from "./agent-appearance";
import { AgentConfiguration } from "@/components/agents/device/agent-configuration";
import { AgentForm } from "@/components/agents/editors/agent-form";
import { ManageConnectionsLink } from "@/components/agents/mcp/manage-connections-link";
import {
  AgentRunSettings,
  AgentWorkingFolder,
} from "@/components/agents/run-settings/agent-run-settings";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { PageBody, SidebarNav } from "@/components/layout/page-layout";
import type { SidebarNavItem } from "@/components/layout/page-layout/sidebar-nav";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { SettingsSectionMenu } from "@/components/layout/settings-section-menu";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  agentSettingsPageLabels,
  agentSettingsPages,
  type AgentSettingsPage,
} from "@/lib/agent-work/agent-sections";
import { savedAgentInput } from "@/lib/agents/saved-agent";
import { useAgentMutations } from "@/queries/agents/mutations";
import { Blocks, Palette, Power, Sparkles, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { toast } from "sonner";

const pageIcons: Record<AgentSettingsPage, LucideIcon> = {
  overview: SlidersHorizontal,
  appearance: Palette,
  running: Power,
  skills: Sparkles,
  mcps: Blocks,
};

const pageDescriptions: Record<Exclude<AgentSettingsPage, "mcps">, string> = {
  overview: "Its name, model and instructions.",
  appearance: "How it looks in messages, lists and pickers.",
  running:
    "Where it runs and which of your messages start its work. Its home desktop keeps each turn’s steps for 90 days after the turn ends.",
  skills: "Substrate apps and the skills it can load when a task needs them.",
};

const appCopy: Record<AgentOptionalAppId, { label: string; description: string }> = {
  tasks: { label: "Tasks", description: "Create, update and assign tasks and projects." },
  crm: { label: "CRM", description: "Work with accounts, deals and pipeline stages." },
};

function AgentGeneralSettings({
  agent,
  local,
  onDeleted,
}: {
  agent: AgentConfigurationView;
  local: boolean;
  onDeleted: () => void;
}) {
  const { userId } = useWorkspaceScope();
  const { save, remove } = useAgentMutations(userId);
  const defaultId = useId();
  const pending = save.isPending || remove.isPending;
  return (
    <div className="grid min-w-0 gap-6">
      <AgentForm
        local={local}
        key={agent.id}
        agent={agent}
        pending={pending}
        error={save.variables?.id === agent.id ? save.error : null}
        onResetError={() => save.reset()}
        onSave={(input, options) => save.mutate(input, { onSuccess: options.onSuccess })}
      />
      <SettingsSection title="Default agent">
        <SettingsCard>
          <SettingsToggle
            id={defaultId}
            label="Default agent"
            description="Make this your default agent across workspaces. This replaces your current default."
            checked={
              save.isPending && save.variables.id === agent.id
                ? (save.variables.isDefault ?? agent.isDefault)
                : agent.isDefault
            }
            disabled={pending}
            onCheckedChange={(isDefault) =>
              save.mutate(savedAgentInput(agent, { isDefault }), {
                onError: () => toast.error("We couldn’t change your default agent. Try again."),
              })
            }
          />
        </SettingsCard>
      </SettingsSection>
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
  agent,
  runSettings,
  page,
  pageLink,
  onDeleted,
}: {
  agent: AgentConfigurationView;
  runSettings?: RunSettings;
  page: AgentSettingsPage;
  /** Where each settings page is. Links keep the rest of the location, such as an open thread. */
  pageLink: (page: AgentSettingsPage) => LinkProps;
  onDeleted: () => void;
}) {
  const nav: SidebarNavItem[] = agentSettingsPages.map((item) => ({
    key: item,
    label: agentSettingsPageLabels[item],
    icon: pageIcons[item],
    link: pageLink(item),
    current: item === page,
  }));
  const groups = [
    {
      label: "Agent",
      items: nav.filter((item) => ["overview", "appearance", "running"].includes(item.key)),
    },
    {
      label: "Tools",
      items: nav.filter((item) => ["skills", "mcps"].includes(item.key)),
    },
  ];
  function pageBody() {
    const homeDevice = runSettings?.homeDevice ?? null;
    switch (page) {
      case "overview":
        return (
          <AgentGeneralSettings agent={agent} local={!!homeDevice?.current} onDeleted={onDeleted} />
        );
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
      case "skills":
      case "mcps": {
        const configuration = (
          <AgentConfiguration
            key={`${agent.harness}/${page}`}
            agentId={agent.id}
            harness={agent.harness}
            section={page}
            homeDevice={homeDevice}
          />
        );
        return page === "mcps" ? (
          configuration
        ) : (
          <div className="grid min-w-0 gap-6">
            <AgentApps agent={agent} />
            {configuration}
          </div>
        );
      }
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
            <SettingsSectionMenu groups={groups} />
          </div>
          <div className="hidden @3xl/settings:block">
            <SidebarNav label="Settings sections" groups={groups} />
          </div>
        </div>
        <PageBody width="reading">
          <SettingsPanel
            title={agentSettingsPageLabels[page]}
            description={
              page === "mcps"
                ? `Choose which connections ${agent.name} can use.`
                : pageDescriptions[page]
            }
            actions={page === "mcps" ? <ManageConnectionsLink /> : undefined}
          >
            {pageBody()}
          </SettingsPanel>
        </PageBody>
      </div>
    </section>
  );
}
