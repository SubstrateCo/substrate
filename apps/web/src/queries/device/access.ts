import type { ManagedDeviceView } from "@substrate/contracts/device-api";

import type { QueryClient } from "@tanstack/react-query";

import { matchesDeviceQuery } from "./keys";
import type { DeviceConnectionScope, DeviceConnectionStatus } from "@/api/device/runtime";

export function removeDeviceQueries(client: QueryClient, scope: DeviceConnectionScope) {
  client.removeQueries({ predicate: ({ queryKey }) => matchesDeviceQuery(queryKey, scope) });
}

/** A changed grant invalidates every private family, including inactive configuration reads. */
export function clearChangedDeviceAccess(
  client: QueryClient,
  principal: Omit<DeviceConnectionScope, "deviceId">,
  previous: readonly ManagedDeviceView[],
  devices: readonly ManagedDeviceView[],
) {
  for (const old of previous) {
    const next = devices.find((device) => device.deviceId === old.deviceId);
    const authorityChanged = !next || next.revokedAt || old.runtimeEpoch !== next.runtimeEpoch;
    const grantsChanged =
      next && old.organizationIds.some((id) => !next.organizationIds.includes(id));
    if (authorityChanged || grantsChanged)
      removeDeviceQueries(client, { ...principal, deviceId: old.deviceId });
  }
}

export function clearEndedDeviceConnection(
  client: QueryClient,
  scope: DeviceConnectionScope,
  status: DeviceConnectionStatus,
) {
  if (status !== "revoked" && status !== "unauthorized") return false;
  removeDeviceQueries(client, scope);
  return true;
}
