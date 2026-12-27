import type { UseQueryResult } from "@tanstack/react-query";

import { LabeledField } from "@/components/forms/labeled-field";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { homeDeviceLabel } from "@/lib/agents/triggers";
import type { AgentDevice } from "@/queries/agents/catalog";
import { useDeviceRuntime } from "@/queries/device/hooks";

export function DesktopPicker({
  devices,
  value,
  onChange,
  disabled,
}: {
  devices: UseQueryResult<AgentDevice[]>;
  value?: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const runtime = useDeviceRuntime();
  if (devices.isPending)
    return <FieldDescription role="status">Loading desktops…</FieldDescription>;
  if (devices.isError)
    return (
      <Button type="button" variant="outline" onClick={() => void devices.refetch()}>
        Retry loading desktops
      </Button>
    );
  if (!devices.data.length)
    return (
      <FieldDescription>
        Sign in to the Substrate desktop app to register a computer, then select it here.
      </FieldDescription>
    );
  const selected = devices.data.find((device) => device.id === value);
  const managed = runtime.devices.find((device) => device.deviceId === selected?.id);
  return (
    <LabeledField
      label={runtime.devices.length ? "Home device" : "Home desktop"}
      renderControl={({ id }) => (
        <OptionSelect
          trigger={{ id, touchTarget: "medium" }}
          disabled={disabled}
          value={selected?.id ?? ""}
          onChange={onChange}
          placeholder="Choose a device"
          options={devices.data
            .filter(
              (device) => !runtime.devices.find((entry) => entry.deviceId === device.id)?.revokedAt,
            )
            .map((device) => ({
              value: device.id,
              label: homeDeviceLabel(device),
            }))}
        />
      )}
    >
      {selected && !selected.online && (
        <FieldDescription>Work waits until {selected.name} comes online.</FieldDescription>
      )}
      {selected?.backgroundPaused && (
        <FieldDescription>Background activity is paused on this desktop.</FieldDescription>
      )}
      {managed && (
        <FieldDescription>
          Harnesses: {managed.capabilities.harnesses.join(", ") || "None reported yet"}.{" "}
          {managed.capabilities.filesystemBrowse
            ? "Folder browsing available."
            : "Folder browsing unavailable."}
        </FieldDescription>
      )}
    </LabeledField>
  );
}
