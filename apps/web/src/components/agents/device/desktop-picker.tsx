import type { UseQueryResult } from "@tanstack/react-query";

import { useId } from "react";

import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import { homeDeviceLabel } from "@/lib/agents/triggers";
import type { AgentDevice } from "@/queries/agents/catalog";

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
  const id = useId();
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
        Sign in to the Substrate desktop app to register a computer. You can assign it later under
        “When it runs”.
      </FieldDescription>
    );
  const selected = devices.data.find((device) => device.id === value);
  return (
    <Field>
      <FieldLabel htmlFor={id}>Home desktop</FieldLabel>
      <OptionSelect
        trigger={{ id, className: "max-md:min-h-11" }}
        disabled={disabled}
        value={selected?.id ?? ""}
        onChange={onChange}
        placeholder="Choose a desktop"
        options={devices.data.map((device) => ({
          value: device.id,
          label: homeDeviceLabel(device),
        }))}
      />
      {selected && !selected.online && (
        <FieldDescription>Work waits until {selected.name} comes online.</FieldDescription>
      )}
      {selected?.backgroundPaused && (
        <FieldDescription>Background activity is paused on this desktop.</FieldDescription>
      )}
    </Field>
  );
}
