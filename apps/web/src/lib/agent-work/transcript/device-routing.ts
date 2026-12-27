import type { ManagedDeviceView } from "@substrate/contracts/device-api";

import type { DeviceConnectionStatus } from "@/api/device/runtime";

export function transcriptDeviceRoute(input: {
  executionDeviceId: string | null | undefined;
  devices: readonly ManagedDeviceView[];
  connectionStatus?: DeviceConnectionStatus;
}) {
  const deviceId = input.executionDeviceId ?? undefined;
  const device = input.devices.find((entry) => entry.deviceId === deviceId);
  const name = device
    ? (device.customName ?? device.reportedName)
    : "The device that ran this turn";
  const inaccessible =
    device?.revokedAt ||
    input.connectionStatus === "revoked" ||
    input.connectionStatus === "unauthorized";
  const staleHeartbeat =
    input.connectionStatus !== "connected" && !device?.online && !device?.relayConnected;
  const offline = !device || staleHeartbeat || input.connectionStatus === "offline";
  let unavailable: string | undefined;
  if (inaccessible)
    unavailable = `${name} is no longer connected to this workspace. Review its access in Settings.`;
  else if (offline)
    unavailable = `${name} is offline or cannot be reached. Its transcript will be available when it reconnects.`;
  return { deviceId, name, unavailable };
}
