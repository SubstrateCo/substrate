import type {
  AgentConfiguration as AgentConfigurationView,
  AgentRunSettings as RunSettings,
} from "@substrate/contracts/agents";

import { Link, type LinkProps } from "@tanstack/react-router";

import { useId } from "react";

import { AgentAppearance } from "./agent-appearance";
import { AppToggles } from "./app-toggles";
import { AgentConfiguration } from "@/components/agents/device/agent-configuration";
import { AgentForm } from "@/components/agents/editors/agent-form";
import {
  AgentRunSettings,
  AgentWorkingFolder,
} from "@/components/agents/run-settings/agent-run-settings";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { PageBody, PageSidebarNav } from "@/components/layout/page-layout";
import {
  SettingsCard,
  SettingsPanel,
  SettingsSection,
  SettingsSectionMenu,
  SettingsToggle,
} from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentSettingsPageLabels, type AgentSettingsPage } from "@/lib/agent-work/agent-sections";
import { agentLink } from "@/lib/navigation/record-links";
import { useAgentMutations, useUpdateAgent } from "@/queries/agents/mutations";
import {
  ArrowRight,
  Blocks,
  Palette,
  Power,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

const pageIcons: Record<AgentSettingsPage, LucideIcon> = {
  overview: SlidersHorizontal,
  appearance: Palette,
  running: Power,
  skills: Sparkles,
  mcps: Blocks,
};

const pageGroups: readonly { label: string; pages: readonly AgentSettingsPage[] }[] = [
  { label: "Agent", pages: ["overview", "appearance", "running"] },
  { label: "Tools", pages: ["skills", "mcps"] },
];

const pageDescriptions: Record<Exclude<AgentSettingsPage, "mcps">, string> = {
  overview: "Its name, model and instructions.",
  appearance: "How it looks in messages, lists and pickers.",
  running:
    "Where it runs and which of your messages start its work. Its home desktop keeps each turn’s steps for 90 days after the turn ends.",
  skills: "Substrate apps and the skills it can load when a task needs them.",
};

function AgentGeneralSettings(props: {
  agent: AgentConfigurationView;
  local: boolean;
  onDeleted: () => void;
}) {
  const { agent } = props;
  const { userId } = useWorkspaceScope();
  const { remove } = useAgentMutations(userId);
  const save = useUpdateAgent(userId);
  const setDefault = useUpdateAgent(userId, "We couldn’t change your default agent. Try again.");
  const defaultId = useId();
  const pending = save.isPending || setDefault.isPending || remove.isPending;
  const savingThis = save.variables?.id === agent.id;
  return (
    <>
      <AgentForm
        local={props.local}
        key={agent.id}
        agent={agent}
        pending={pending}
        error={savingThis ? save.error : null}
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
              setDefault.isPending && setDefault.variables.id === agent.id
                ? (setDefault.variables.isDefault ?? agent.isDefault)
                : agent.isDefault
            }
            disabled={pending}
            onCheckedChange={(isDefault) => setDefault.mutate({ id: agent.id, isDefault })}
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
          void remove
            .mutateAsync(agent.id)
            .then(() => {
              toast.success("Agent deleted.");
              onDone();
              props.onDeleted();
            })
            .catch(() => {})
        }
      />
    </>
  );
}

/** The optional Substrate apps the agent uses. It always keeps the core tools. */
function AgentApps({ agent }: { agent: AgentConfigurationView }) {
  const { userId } = useWorkspaceScope();
  const save = useUpdateAgent(userId);
  const shown = save.isPending && save.variables.id === agent.id ? save.variables : agent;
  return (
    <AppToggles
      description="Each app adds its skill and tools. It can always reply, message and search."
      disabledApps={shown.disabledApps ?? agent.disabledApps}
      pending={save.isPending}
      error={save.variables?.id === agent.id ? save.error : null}
      onChange={(disabledApps) => {
        save.reset();
        save.mutate({ id: agent.id, disabledApps });
      }}
    />
  );
}

export function AgentSettings(props: {
  agent: AgentConfigurationView;
  runSettings?: RunSettings;
  page: AgentSettingsPage;
  pageLink: (page: AgentSettingsPage) => LinkProps;
  onDeleted: () => void;
}) {
  const { agent, page } = props;
  const { organizationId } = useWorkspaceScope();
  const groups = pageGroups.map((group) => ({
    label: group.label,
    items: group.pages.map((item) => ({
      key: item,
      label: agentSettingsPageLabels[item],
      icon: pageIcons[item],
      link: props.pageLink(item),
      current: item === page,
    })),
  }));
  const homeDevice = props.runSettings?.homeDevice ?? null;

  let body;
  if (page === "overview")
    body = (
      <AgentGeneralSettings
        agent={agent}
        local={!!homeDevice?.current}
        onDeleted={props.onDeleted}
      />
    );
  else if (page === "appearance") body = <AgentAppearance agent={agent} />;
  else if (page === "running")
    body = (
      <>
        {props.runSettings && (
          <AgentRunSettings key={agent.id} agent={agent} settings={props.runSettings} />
        )}
        <AgentWorkingFolder agent={agent} homeDevice={homeDevice} />
      </>
    );
  else {
    const configuration = (
      <AgentConfiguration
        key={`${agent.harness}/${page}`}
        agentId={agent.id}
        harness={agent.harness}
        section={page}
        homeDevice={homeDevice}
      />
    );
    body =
      page === "mcps" ? (
        configuration
      ) : (
        <>
          <AgentApps agent={agent} />
          {configuration}
        </>
      );
  }

  return (
    <section
      aria-label="Agent settings"
      className="@container/settings flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl/settings:flex-row">
        <div className="shrink-0 border-b bg-sidebar px-3 py-3 text-sidebar-foreground @3xl/settings:w-56 @3xl/settings:overflow-y-auto @3xl/settings:border-r @3xl/settings:border-b-0 @3xl/settings:py-6">
          <div className="@3xl/settings:hidden">
            <SettingsSectionMenu groups={groups} />
          </div>
          <div className="hidden @3xl/settings:block">
            <PageSidebarNav label="Settings sections" groups={groups} />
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
            actions={
              page === "mcps" ? (
                <Button asChild variant="link" size="selection">
                  <Link {...agentLink(organizationId, undefined, { section: "connections" })}>
                    Manage connections <ArrowRight aria-hidden />
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {body}
          </SettingsPanel>
        </PageBody>
      </div>
    </section>
  );
}
