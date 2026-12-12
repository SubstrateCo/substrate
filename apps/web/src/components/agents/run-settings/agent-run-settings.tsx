import {
  type AgentConfiguration,
  type AgentRunSettings as AgentRunSettingsData,
} from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SegmentedControl } from "@/components/forms/segmented-control";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { savedAgentInput } from "@/lib/agents/saved-agent";
import { homeDeviceLabel } from "@/lib/agents/triggers";
import { isDesktop } from "@/lib/desktop/auth";
import { agentStatusOptions } from "@/queries/agent-work/server";
import { useAgentConfigurationMutations } from "@/queries/agents/configuration-mutations";
import {
  localAgentConfiguration,
  localConfigurationOptions,
} from "@/queries/agents/local-configuration";
import { useAgentMutations, useAgentRunSettingsMutations } from "@/queries/agents/mutations";
import { useRealtimeLive } from "@/queries/realtime/health";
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
  return (
    <SettingsSection title={title} description={description}>
      <SettingsCard>
        <div className="min-w-0 divide-y">{children}</div>
      </SettingsCard>
    </SettingsSection>
  );
}

export function TriggersGroup({ children }: { children: ReactNode }) {
  return (
    <RunSettingsGroup
      title="Agent behavior"
      description="Memory and subscription reviews run at every activity level."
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
  const { userId, organizationId } = useWorkspaceScope();
  const realtimeLive = useRealtimeLive(organizationId);
  const statuses = useQuery({
    ...agentStatusOptions(userId, organizationId, realtimeLive),
    enabled: !!settings.homeDevice,
  });
  const onDevice = statuses.data?.filter((status) => status.device?.id === settings.homeDevice?.id);
  const counts = onDevice
    ? ` In this workspace: ${onDevice.filter((status) => status.state === "working").length} agents working, ${onDevice.reduce((sum, status) => sum + status.queuedCount, 0)} inputs waiting.`
    : "";
  const { home, triggers } = useAgentRunSettingsMutations(userId, settings.agentId);
  const { save } = useAgentMutations(userId);
  const pending = triggers.isPending ? triggers.variables : null;
  const activity = pending && "activity" in pending ? pending.activity : settings.activity;
  const autonomy = pending && "autonomy" in pending ? pending.autonomy : settings.autonomy;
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
        {homeDevice && (
          <SettingsToggle
            id="device-background-pause"
            label={`Pause background activity on ${homeDevice.name}`}
            description={`Applies to all your agents on this computer, including reviews. Direct requests still work.${counts}`}
            checked={
              pending && "backgroundPaused" in pending
                ? pending.backgroundPaused
                : homeDevice.backgroundPaused
            }
            disabled={saving || home.isPending}
            onCheckedChange={(backgroundPaused) =>
              triggers.mutate({ agentId: agent.id, deviceId: homeDevice.id, backgroundPaused })
            }
          />
        )}
      </RunSettingsGroup>
      <FormMessage
        error={home.error}
        errorDescription="We couldn’t move this agent to this device. Try again."
      />
      <TriggersGroup>
        <SettingsRow
          label="Activity"
          description={
            {
              request: "Only when you ask. Schedules and automatic follow-ups wait.",
              assigned: "Also continue assigned work and run approved schedules.",
              proactive: "Also watch for opportunities in authorized sources.",
            }[activity]
          }
          control={
            <SegmentedControl<AgentRunSettingsData["activity"]>
              aria-label="Activity"
              value={activity}
              disabled={saving}
              options={[
                { value: "request", label: "On request" },
                { value: "assigned", label: "Assigned work" },
                { value: "proactive", label: "Proactive" },
              ]}
              onValueChange={(activity) => triggers.mutate({ agentId: agent.id, activity })}
            />
          }
        />
        <SettingsRow
          label="Autonomy"
          description={
            {
              suggest: "Recommend next steps. Explicitly approved actions still run.",
              prepare: "Investigate and draft privately. Ask before unrequested changes.",
              act: "Make changes within the scope you allow.",
            }[autonomy]
          }
          control={
            <SegmentedControl<AgentRunSettingsData["autonomy"]>
              aria-label="Autonomy"
              value={autonomy}
              disabled={saving}
              options={[
                { value: "suggest", label: "Suggest" },
                { value: "prepare", label: "Prepare" },
                { value: "act", label: "Act" },
              ]}
              onValueChange={(autonomy) => triggers.mutate({ agentId: agent.id, autonomy })}
            />
          }
        />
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
    <SettingsSection
      title="Working folder"
      description="Where it reads and writes files on its desktop."
    >
      <SettingsCard>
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
        <FormMessage
          error={chooseWorkspace.error ?? clearWorkspace.error}
          errorDescription="We couldn’t use that folder. Choose a folder outside Substrate’s own folders."
        />
      </SettingsCard>
    </SettingsSection>
  );
}
