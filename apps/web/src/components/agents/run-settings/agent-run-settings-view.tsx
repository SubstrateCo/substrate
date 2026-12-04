import {
  agentTriggers,
  type AgentRunSettings,
  type AgentTriggerSetting,
} from "@substrate/contracts/agents";

import { useId, type ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { GroupTitle, SettingsRow, SettingsToggle } from "@/components/layout/settings-section";
import { homeDeviceLabel } from "@/lib/agents/triggers";

type HomeDevice = Pick<
  NonNullable<AgentRunSettings["homeDevice"]>,
  "name" | "online" | "current"
> | null;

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

export function AgentRunSettingsView({
  enabled,
  triggers,
  homeDevice,
  canRunHere,
  moving,
  saving,
  moveError,
  saveError,
  onRunHere,
  onEnabledChange,
  onTriggerChange,
}: {
  enabled: boolean;
  triggers: readonly AgentTriggerSetting[];
  homeDevice: HomeDevice;
  canRunHere: boolean;
  moving: boolean;
  saving: boolean;
  moveError?: Error | null;
  saveError?: Error | null;
  onRunHere: () => void;
  onEnabledChange: (enabled: boolean) => void;
  onTriggerChange: (kind: AgentTriggerSetting["kind"], enabled: boolean) => void;
}) {
  return (
    <div className="grid min-w-0 gap-6">
      <RunSettingsGroup title="Agent">
        <SettingsToggle
          label="Enabled"
          description="When it’s off, it starts no new work."
          id="agent-enabled"
          checked={enabled}
          disabled={saving}
          onCheckedChange={onEnabledChange}
        />
        <SettingsRow
          label="Runs on"
          description={homeDeviceLabel(homeDevice)}
          control={
            canRunHere &&
            !homeDevice?.current && (
              <PendingButton size="sm" variant="outline" pending={moving} onClick={onRunHere}>
                Run on this device
              </PendingButton>
            )
          }
        />
      </RunSettingsGroup>
      <FormMessage
        error={moveError}
        errorDescription="We couldn’t move this agent to this device. Try again."
      />
      <TriggersGroup>
        {triggers.map((trigger) => (
          <SettingsToggle
            key={trigger.kind}
            label={agentTriggers[trigger.kind].title}
            description={agentTriggers[trigger.kind].description}
            id={`agent-trigger-${trigger.kind}`}
            checked={trigger.enabled}
            disabled={saving}
            onCheckedChange={(next) => onTriggerChange(trigger.kind, next)}
          />
        ))}
      </TriggersGroup>
      <FormMessage error={saveError} errorDescription="We couldn’t save that change. Try again." />
    </div>
  );
}
