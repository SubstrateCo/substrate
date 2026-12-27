import { useDeviceTarget } from "./hooks";
import { getDeviceRuntime } from "@/api/device/runtime";

export function useHarnessTarget(
  organizationId: string,
  agentId?: string,
  _local = true,
  deviceId?: string,
) {
  const target = useDeviceTarget(organizationId, deviceId, agentId);
  return {
    target,
    available: target.kind === "device",
    deviceId:
      target.kind === "device"
        ? target.device.deviceId
        : (deviceId ?? getDeviceRuntime().localDeviceId),
  };
}
