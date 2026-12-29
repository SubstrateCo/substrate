import type { ManagedDeviceView } from "@substrate/contracts/device-api";

export const deviceA = "f4ba97b5-2179-47af-a77a-311d44628412";
export const deviceB = "d5a28541-4b97-4c13-ae36-96d325e67d8f";

export function managedDevice(fields: Partial<ManagedDeviceView> = {}): ManagedDeviceView {
  return {
    deviceId: deviceA,
    userId: "user",
    name: "Office computer",
    customName: "Office computer",
    reportedName: "office-host",
    protocolVersion: 1,
    runtimeVersion: "test",
    runtimeEpoch: 1,
    platform: "linux",
    deviceKind: "standalone_daemon",
    capabilities: { harnesses: ["codex"], filesystemBrowse: true, interfacePreview: false },
    online: true,
    revokedAt: null,
    organizationIds: ["org"],
    directEndpoints: [{ kind: "public", url: "https://office.example" }],
    endpointsObservedAt: null,
    ...fields,
  };
}
