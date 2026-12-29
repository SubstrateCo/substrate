import type { DeviceInput, DeviceOperation } from "@substrate/device-client";

import { requireDevice } from "./runtime";

type ScopedInput<K extends DeviceOperation> = Omit<DeviceInput<K>, "organizationId">;

export async function readDeviceHarnessStatus(
  organizationId: string,
  refresh = false,
  deviceId?: string,
) {
  const target = requireDevice(organizationId, deviceId);
  return target.connection.client.harnessStatus({ organizationId, refresh });
}

/** Native job reads already carry their session/job identity and must not resynchronize. */
export async function readDeviceInstall(
  organizationId: string,
  input: ScopedInput<"harnessInstallRead">,
  deviceId?: string,
) {
  const target = requireDevice(organizationId, deviceId);
  return target.connection.client.harnessInstallRead({ organizationId, ...input });
}

export async function readDeviceSignIn(
  organizationId: string,
  input: ScopedInput<"harnessSignInRead">,
  deviceId?: string,
) {
  const target = requireDevice(organizationId, deviceId);
  return target.connection.client.harnessSignInRead({ organizationId, ...input });
}
