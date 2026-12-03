import { SettingsRow } from "@/components/layout/settings-section";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { resolveMediaDeviceId } from "@/lib/device-preferences/media";

export function MediaDeviceSelect({
  label,
  kind,
  savedId,
  devices,
  disabled,
  onChange,
}: {
  label: string;
  kind: MediaDeviceKind;
  savedId: string;
  devices: MediaDeviceInfo[];
  disabled?: boolean;
  onChange: (id: string) => void;
}) {
  const available = devices.filter((device) => device.kind === kind && device.deviceId);
  const resolved = resolveMediaDeviceId(savedId, kind, devices);
  let description: string | undefined;
  if (disabled && kind === "audiooutput")
    description = "This app uses your system output. Change it in your system sound settings.";
  else if (disabled) description = "Media devices are unavailable in this app environment.";
  else if (savedId && !resolved)
    description = "Saved device unavailable. Using System default until it reconnects.";
  else if (available.length === 0)
    description = "No devices listed. Connect a device and allow access with a test.";
  return (
    <SettingsRow
      label={label}
      description={description}
      control={
        <Select
          value={resolved || "system-default"}
          disabled={disabled}
          onValueChange={(value) => onChange(value === "system-default" ? "" : value)}
        >
          <SelectTrigger aria-label={label} className="w-56 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="system-default">System default</SelectItem>
            {available
              .filter((device) => device.deviceId !== "default")
              .map((device, index) => (
                <SelectItem key={device.deviceId} value={device.deviceId}>
                  {device.label || `${label} ${index + 1}`}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      }
    />
  );
}
