import type {
  AgentConfiguration,
  AgentRunSettings as AgentRunSettingsData,
} from "@substrate/contracts/agents";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { DesktopPicker } from "@/components/agents/device/desktop-picker";
import { RemoteWorkspaceBrowser } from "@/components/devices/workspace-browser";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { localDeviceBridge } from "@/lib/desktop/bridges";
import { resourceState } from "@/lib/resource-state";
import { agentActivityOptions, agentWorkRefetch } from "@/queries/agent-work/server";
import { agentDevicesOptions } from "@/queries/agents/catalog";
import { useAgentConfigurationMutations } from "@/queries/agents/configuration-mutations";
import {
  localAgentConfiguration,
  localConfigurationOptions,
} from "@/queries/agents/local-configuration";
import { useAgentRunSettingsMutations, useUpdateAgent } from "@/queries/agents/mutations";
import { useDeviceRuntime, useDeviceTarget } from "@/queries/device/hooks";
import { useRealtimeLive } from "@/queries/realtime/health";
import { toast } from "sonner";

export function AgentRunSettings({
  agent,
  settings,
}: {
  agent: AgentConfiguration;
  settings: AgentRunSettingsData;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const realtimeLive = useRealtimeLive(organizationId);
  const countsQuery = useInfiniteQuery({
    ...agentActivityOptions(userId, organizationId, agent.id),
    enabled: !!settings.homeDevice,
    refetchInterval: agentWorkRefetch(realtimeLive, () => null),
    select: (data) => data.pages[0]?.deviceCounts,
  });
  const onDevice = countsQuery.data;
  const counts =
    onDevice && onDevice.deviceId === settings.homeDevice?.id && !countsQuery.error
      ? `Across your workspaces: ${onDevice.running} active, ${onDevice.waiting} waiting.`
      : undefined;
  const { home, triggers } = useAgentRunSettingsMutations(userId, settings.agentId);
  const save = useUpdateAgent(userId);
  const pending = triggers.isPending ? triggers.variables : null;
  const proactiveEnabled =
    pending && "proactiveEnabled" in pending ? pending.proactiveEnabled : settings.proactiveEnabled;
  const saving = triggers.isPending || save.isPending;
  const homeDevice = settings.homeDevice;
  const devices = useQuery(agentDevicesOptions(userId));
  const [selected, setSelected] = useState<string>();
  const target = devices.data?.find((device) => device.id === selected);

  return (
    <div className="grid min-w-0 gap-6">
      <SettingsSection title="Agent">
        <SettingsCard divided>
          <SettingsToggle
            label="Enabled"
            description="Turning this off stops current work and prevents new starts."
            id="agent-enabled"
            checked={save.isPending ? (save.variables.enabled ?? agent.enabled) : agent.enabled}
            disabled={saving}
            onCheckedChange={(enabled) => {
              triggers.reset();
              save.mutate({ id: agent.id, enabled });
            }}
          />
          <div className="grid min-w-0 gap-2 py-3">
            <DesktopPicker
              devices={devices}
              value={selected ?? homeDevice?.id}
              disabled={saving || home.isPending}
              onChange={(id) => {
                home.reset();
                setSelected(id);
              }}
            />
            {target && target.id !== homeDevice?.id && devices.isSuccess && (
              <>
                {homeDevice && (
                  <p className="text-sm text-muted-foreground">
                    Moving stops active work on {homeDevice.name}. Local files, memory and
                    transcripts stay there. Check the runtime and account on {target.name}.
                  </p>
                )}
                <div className="flex w-fit shrink-0">
                  <PendingButton
                    size="selection"
                    variant="outline"
                    pending={home.isPending}
                    disabled={saving}
                    onClick={() =>
                      home.mutate(target.id, {
                        onSuccess: () => {
                          setSelected(undefined);
                          toast.success(`${agent.name} assigned to ${target.name}.`);
                        },
                      })
                    }
                  >
                    {homeDevice ? "Move agent" : "Assign desktop"}
                  </PendingButton>
                </div>
              </>
            )}
          </div>
        </SettingsCard>
      </SettingsSection>
      <FormMessage
        error={home.error}
        errorDescription="We couldn’t assign this desktop. Check your selection and try again."
      />
      {homeDevice && (
        <SettingsSection title={`All your agents on ${homeDevice.name}`} description={counts}>
          <SettingsCard divided>
            <SettingsToggle
              id="device-one-task"
              label="Run one task at a time"
              description="Reduce the load on this computer. Current work finishes first, then your agents take turns across all workspaces."
              checked={
                pending && "oneTaskAtATime" in pending
                  ? pending.oneTaskAtATime
                  : homeDevice.oneTaskAtATime
              }
              disabled={saving || home.isPending}
              onCheckedChange={(oneTaskAtATime) =>
                triggers.mutate({ agentId: agent.id, deviceId: homeDevice.id, oneTaskAtATime })
              }
            />
            <SettingsToggle
              id="device-background-pause"
              label="Pause background activity"
              description="Pause new automatic work and memory reviews. Current work and direct requests can continue."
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
          </SettingsCard>
        </SettingsSection>
      )}
      <SettingsSection title="Agent behavior">
        <SettingsCard divided>
          <SettingsToggle
            id="agent-proactive"
            label="Proactive assistance"
            description="Let Jev choose this agent for ambiguous thread replies and let the agent start work on its own. You can always message or mention it directly."
            checked={proactiveEnabled}
            disabled={saving}
            onCheckedChange={(proactiveEnabled) =>
              triggers.mutate({ agentId: agent.id, proactiveEnabled })
            }
          />
        </SettingsCard>
      </SettingsSection>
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
  const runtime = useDeviceRuntime();
  const target = useDeviceTarget(organizationId, undefined, agent.id);
  const [browsing, setBrowsing] = useState(false);
  const remote =
    target.kind === "device" &&
    (target.device.deviceId !== runtime.localDeviceId || !localDeviceBridge());
  const local = localAgentConfiguration(
    userId,
    organizationId,
    agent.id,
    agent.harness,
    !!homeDevice?.current,
  );
  const configuration = useQuery(localConfigurationOptions(userId, local));
  const { chooseWorkspace, clearWorkspace } = useAgentConfigurationMutations(local);
  const state = resourceState(configuration);
  const path = state.data?.workspace ?? null;
  const reading = !state.data;
  const busy = chooseWorkspace.isPending || clearWorkspace.isPending;

  let detail = path ?? "Its own folder in Substrate.";
  if (!local)
    detail = homeDevice?.name
      ? `Open settings on ${homeDevice.name} to change it.`
      : "Open settings on the desktop it runs on to change it.";
  else if (state.status === "loading") detail = "Reading this agent’s folder";
  else if (reading) detail = "Folder unavailable.";

  return (
    <SettingsSection title="Working folder">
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
                    disabled={busy || reading}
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
                  disabled={
                    busy || reading || (remote && !target.device.capabilities.filesystemBrowse)
                  }
                  onClick={() => {
                    clearWorkspace.reset();
                    if (remote) setBrowsing(true);
                    else chooseWorkspace.mutate();
                  }}
                >
                  Choose folder
                </PendingButton>
              </>
            )
          }
        />
        {!!local && state.error && (
          <ErrorState
            variant="inline"
            title="Couldn’t read this agent’s folder"
            description={
              state.status === "unavailable"
                ? "You no longer have access to this agent’s folder."
                : "Check this desktop and try again."
            }
            onRetry={
              state.status !== "unavailable" && !configuration.isFetching
                ? () => void configuration.refetch()
                : undefined
            }
          />
        )}
        <FormMessage
          error={chooseWorkspace.error ?? clearWorkspace.error}
          errorDescription="We couldn’t use that folder. Choose a folder outside Substrate’s own folders."
        />
      </SettingsCard>
      {browsing && target.kind === "device" && (
        <RemoteWorkspaceBrowser
          deviceId={target.device.deviceId}
          deviceName={target.device.customName ?? target.device.reportedName}
          agentId={agent.id}
          onClose={() => setBrowsing(false)}
        />
      )}
    </SettingsSection>
  );
}
