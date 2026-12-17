import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { mediaDeviceChoices } from "@/lib/device-preferences/media";

type DeviceChoices = ReturnType<typeof mediaDeviceChoices>;

export function MediaDeviceSelect({
  choice: { label, value, disabled, options },
  meetingFieldId: id,
  onChange,
}: {
  choice: DeviceChoices[keyof DeviceChoices];
  meetingFieldId?: string;
  onChange: (id: string) => void;
}) {
  // Only the meeting dialog lists the browser's "default" device separately.
  const listed = id ? options : options.filter((device) => device.deviceId !== "default");
  return (
    <Select
      value={value || "system-default"}
      disabled={disabled}
      onValueChange={(next) => onChange(next === "system-default" ? "" : next)}
    >
      <div className={id ? "grid" : "grid w-56 max-w-full"}>
        <SelectTrigger id={id} aria-label={id ? undefined : label} width="fill">
          <SelectValue />
        </SelectTrigger>
      </div>
      <SelectContent>
        <SelectItem value="system-default">System default</SelectItem>
        {listed.map((device, index) => (
          <SelectItem key={device.deviceId} value={device.deviceId}>
            {device.label || `${label} ${index + 1}`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
