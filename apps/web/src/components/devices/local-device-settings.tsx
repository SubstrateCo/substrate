import type { LocalDeviceMode } from "@substrate/contracts/desktop/local-device-ipc";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { InlineNotice } from "@/components/feedback/inline-notice";
import {
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsToggle,
} from "@/components/layout/settings";
import { localDeviceBridge } from "@/lib/desktop/bridges";
import { useLocalDevice, useLocalDeviceAction } from "@/queries/devices/local-device";
import { Laptop } from "lucide-react";

export function ReconnectLocalDevice({ userId }: { userId: string }) {
  const { data: status } = useLocalDevice(userId);
  const reconnect = useLocalDeviceAction(userId);
  if (status?.state !== "needs_reconnect") return null;
  return (
    <InlineNotice
      icon={Laptop}
      action={
        <PendingButton
          size="sm"
          pending={reconnect.isPending}
          onClick={() => reconnect.mutate((bridge) => bridge.reconnect({ adoptAgents: true }))}
        >
          Reconnect this device
        </PendingButton>
      }
      error={reconnect.error?.message}
    >
      Substrate couldn’t finish moving your agents to this device. Your original local files are
      still available. Reconnect to retry the transfer.
    </InlineNotice>
  );
}

export function LocalDeviceSettings({ userId }: { userId: string }) {
  const { data: status } = useLocalDevice(userId);
  const update = useLocalDeviceAction(userId);
  if (!localDeviceBridge() || !status) return null;
  return (
    <SettingsSection title="This device">
      <SettingsCard>
        <SettingsSelect<LocalDeviceMode>
          id="local-device-mode"
          label="Run agents"
          description="Choose where Substrate runs your agents."
          value={status.mode}
          disabled={update.isPending}
          options={[
            { value: "bundled_local", label: "On this computer" },
            { value: "external_local", label: "Use an existing local device" },
            { value: "remote_only", label: "On other devices only" },
          ]}
          onChange={(mode) => update.mutate((bridge) => bridge.setMode(mode))}
        />
        <SettingsToggle
          id="local-device-background"
          label="Keep my agents running after I close Substrate"
          description="Your agents can continue working while the app is closed."
          checked={status.backgroundPersistence}
          disabled={
            update.isPending ||
            (status.ownership !== "bundled" && !status.backgroundPersistence) ||
            status.mode !== "bundled_local"
          }
          onCheckedChange={(enabled) =>
            update.mutate((bridge) => bridge.setBackgroundPersistence(enabled))
          }
        />
        <FormMessage error={update.error ?? (status.error ? new Error(status.error) : null)} />
      </SettingsCard>
    </SettingsSection>
  );
}
