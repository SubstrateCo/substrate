import {
  agentTriggers,
  type AgentConfiguration,
  type AgentRunSettings as AgentRunSettingsData,
} from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import { useId, type ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { GroupTitle, SettingsRow, SettingsToggle } from "@/components/layout/settings-section";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { savedAgentInput } from "@/lib/agents/saved-agent";
import { homeDeviceLabel, triggersInput } from "@/lib/agents/triggers";
import { isDesktop } from "@/lib/desktop/auth";
import { useAgentConfigurationMutations } from "@/queries/agents/configuration-mutations";
import {
  localAgentConfiguration,
  localConfigurationOptions,
} from "@/queries/agents/local-configuration";
import { useAgentMutations, useAgentRunSettingsMutations } from "@/queries/agents/mutations";
import { toast } from "sonner";

/** A titled group of setting rows split by dividers. */
function RunSettingsGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3">
      <GroupTitle id={`${id}-title`} title={title} description={description} />
      <div className="grid min-w-0 divide-y border-y">{children}</div>
    </section>
  );
}

export function TriggersGroup({ children }: { children: ReactNode }) {
  return (
    <RunSettingsGroup
      title="Starts work when"
      description="Only your messages start its work. Other people’s messages give it context."
    >
      {children}
    </RunSettingsGroup>
  );
}

export function AgentRunSettings({
  agent,
  settings,
}: {
  agent: AgentConfiguration;
  settings: AgentRunSettingsData;
}) {
  const { userId } = useWorkspaceScope();
  const { home, triggers } = useAgentRunSettingsMutations(userId, settings.agentId);
  const { save } = useAgentMutations(userId);
  const shownTriggers = triggers.isPending
    ? settings.triggers.map((trigger) => ({
        ...trigger,
        enabled:
          triggers.variables.triggers.find((next) => next.kind === trigger.kind)?.enabled ??
          trigger.enabled,
      }))
    : settings.triggers;
  const saving = triggers.isPending || save.isPending;
  const homeDevice = settings.homeDevice;
  return (
    <div className="grid min-w-0 gap-6">
      <RunSettingsGroup title="Agent">
        <SettingsToggle
          label="Enabled"
          description="When it’s off, it starts no new work."
          id="agent-enabled"
          checked={save.isPending ? save.variables.enabled : agent.enabled}
          disabled={saving}
          onCheckedChange={(enabled) => {
            triggers.reset();
            save.mutate(savedAgentInput(agent, { enabled }));
          }}
        />
        <SettingsRow
          label="Runs on"
          description={homeDeviceLabel(homeDevice)}
          control={
            isDesktop() &&
            !homeDevice?.current && (
              <PendingButton
                size="sm"
                variant="outline"
                pending={home.isPending}
                onClick={() =>
                  home.mutate(undefined, {
                    onSuccess: () => toast.success(`${agent.name} now runs on this device.`),
                  })
                }
              >
                Run on this device
              </PendingButton>
            )
          }
        />
      </RunSettingsGroup>
      <FormMessage
        error={home.error}
        errorDescription="We couldn’t move this agent to this device. Try again."
      />
      <TriggersGroup>
        {shownTriggers.map((trigger) => (
          <SettingsToggle
            key={trigger.kind}
            label={agentTriggers[trigger.kind].title}
            description={agentTriggers[trigger.kind].description}
            id={`agent-trigger-${trigger.kind}`}
            checked={trigger.enabled}
            disabled={saving}
            onCheckedChange={(enabled) => {
              save.reset();
              triggers.mutate(
                triggersInput(
                  settings.agentId,
                  settings.triggers.map((item) =>
                    item.kind === trigger.kind ? { ...item, enabled } : item,
                  ),
                ),
              );
            }}
          />
        ))}
      </TriggersGroup>
      <FormMessage
        error={triggers.error ?? save.error}
        errorDescription="We couldn’t save that change. Try again."
      />
    </div>
  );
}

export function AgentWorkingFolder({
  agent,
  homeDevice,
}: {
  agent: AgentConfiguration;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const local = localAgentConfiguration(
    userId,
    organizationId,
    agent.id,
    agent.harness,
    !!homeDevice?.current,
  );
  const configuration = useQuery(localConfigurationOptions(userId, local));
  const { chooseWorkspace, clearWorkspace } = useAgentConfigurationMutations(local);
  const id = useId();
  const path = configuration.data?.workspace ?? null;
  const reading = !configuration.data;
  const busy = chooseWorkspace.isPending || clearWorkspace.isPending;
  let detail = path ?? "Its own folder in Substrate.";
  if (!local)
    detail = homeDevice?.name
      ? `Open settings on ${homeDevice.name} to change it.`
      : "Open settings on the desktop it runs on to change it.";
  else if (reading) detail = "Reading this agent’s folder";
  return (
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3">
      <GroupTitle
        id={`${id}-title`}
        title="Working folder"
        description="Where it reads and writes files on its desktop."
      />
      <div className="grid min-w-0 border-y">
        <SettingsRow
          label="Folder"
          description={<span className="break-all">{detail}</span>}
          control={
            !!local && (
              <>
                {path && (
                  <PendingButton
                    size="sm"
                    variant="ghost"
                    pending={clearWorkspace.isPending}
                    disabled={busy}
                    onClick={() => {
                      chooseWorkspace.reset();
                      clearWorkspace.mutate();
                    }}
                  >
                    Use its own folder
                  </PendingButton>
                )}
                <PendingButton
                  size="sm"
                  variant="outline"
                  pending={chooseWorkspace.isPending}
                  disabled={busy || reading}
                  onClick={() => {
                    clearWorkspace.reset();
                    chooseWorkspace.mutate();
                  }}
                >
                  Choose folder
                </PendingButton>
              </>
            )
          }
        />
      </div>
      <FormMessage
        error={chooseWorkspace.error ?? clearWorkspace.error}
        errorDescription="We couldn’t use that folder. Choose a folder outside Substrate’s own folders."
      />
    </section>
  );
}
