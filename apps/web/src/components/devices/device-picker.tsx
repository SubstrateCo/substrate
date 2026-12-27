import { selectDevice, targetDeviceId } from "@/api/device/runtime";
import { OptionSelect } from "@/components/forms/option-select";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { Laptop, WifiOff } from "lucide-react";

export function DevicePicker({ organizationId }: { organizationId: string }) {
  const runtime = useDeviceRuntime();
  const devices = runtime.devices.filter(
    (device) => !device.revokedAt && device.organizationIds.includes(organizationId),
  );
  if (!devices.length) return null;
  return (
    <OptionSelect
      trigger={{ "aria-label": "Device" }}
      value={targetDeviceId(organizationId)}
      onChange={(id) => selectDevice(organizationId, id)}
      placeholder="Choose device"
      options={devices.map((device) => ({
        value: device.deviceId,
        label: `${device.customName ?? device.reportedName} · ${device.online ? "Online" : "Offline"}`,
        icon: device.online ? <Laptop aria-hidden /> : <WifiOff aria-hidden />,
      }))}
    />
  );
}
