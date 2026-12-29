import type {
  AgentConfiguration as AgentConfigurationView,
  AgentRunSettings as RunSettings,
} from "@substrate/contracts/agents";

import { Link, type LinkProps } from "@tanstack/react-router";

import { useId } from "react";

import { AgentAppearance } from "./agent-appearance";
import { AgentSettingsLayout } from "./agent-settings-layout";
import { AppToggles } from "./app-toggles";
import { AgentConfiguration } from "@/components/agents/device/agent-configuration";
import { useAgentForm } from "@/components/agents/editors/agent-form";
import {
  AgentRunSettings,
  AgentWorkingFolder,
} from "@/components/agents/run-settings/agent-run-settings";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import type { PageSidebarNavGroup } from "@/components/layout/page-layout/page-sidebar-nav";
import { SettingsCard, SettingsSection, SettingsToggle } from "@/components/layout/settings";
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

function AgentGeneralSettings(props: {
  agent: AgentConfigurationView;
  groups: readonly PageSidebarNavGroup[];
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
  const editor = useAgentForm({
    agent,
    local: props.local,
    pending: remove.isPending || setDefault.isPending,
    onSave: async (input) => {
      await save.mutateAsync(input);
    },
  });
  return (
    <AgentSettingsLayout
      groups={props.groups}
      title={agentSettingsPageLabels.overview}
      width="reading"
      actions={editor.status}
    >
      {editor.fields}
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
    </AgentSettingsLayout>
  );
}

/** The optional Substrate apps the agent uses. It always keeps the core tools. */
function AgentApps({ agent }: { agent: AgentConfigurationView }) {
  const { userId } = useWorkspaceScope();
  const save = useUpdateAgent(userId);
  const shown = save.isPending && save.variables.id === agent.id ? save.variables : agent;
  return (
    <AppToggles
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

  if (page === "overview")
    return (
      <AgentGeneralSettings
        key={agent.id}
        groups={groups}
        agent={agent}
        local={!!homeDevice?.current}
        onDeleted={props.onDeleted}
      />
    );
  let body;
  if (page === "appearance") body = <AgentAppearance agent={agent} />;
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
    <AgentSettingsLayout
      width={page === "skills" || page === "mcps" ? "full" : "reading"}
      groups={groups}
      title={agentSettingsPageLabels[page]}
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
    </AgentSettingsLayout>
  );
}
