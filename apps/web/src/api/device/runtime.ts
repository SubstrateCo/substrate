import type { LocalDeviceStatus } from "@substrate/contracts/desktop/local-device-ipc";
import type { ManagedDeviceView } from "@substrate/contracts/device-api";
import {
  DeviceClientError,
  DeviceConnectionManager,
  type DeviceConnection,
  type DeviceConnectionRoute,
  type DeviceConnectionTarget,
} from "@substrate/device-client";

import { mintDeviceConnectGrant } from "../devices/requests";

export type DeviceConnectionScope = Pick<
  DeviceConnection["target"],
  "platformOrigin" | "userId" | "deviceId"
>;
export type DeviceConnectionStatus = ReturnType<DeviceConnection["getSnapshot"]>["status"];

export const platformOrigin = () =>
  typeof location === "undefined" ? "http://localhost" : location.origin;

export const deviceConnections = new DeviceConnectionManager({
  connectGrant: async (input, signal) => {
    if (input.platformOrigin !== platformOrigin())
      throw new DeviceClientError({
        code: "unauthorized",
        message: "The signed-in platform changed.",
      });
    try {
      return await mintDeviceConnectGrant(
        input.deviceId,
        {
          clientPublicKeyThumbprint: input.clientPublicKeyThumbprint,
          organizationIds: input.organizationIds,
        },
        signal,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        (error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN")
      )
        throw new DeviceClientError({
          code: "unauthorized",
          message: "This device is no longer authorized. Review its workspace access in Settings.",
        });
      throw error;
    }
  },
});

interface DeviceRuntime {
  userId: string;
  organizationId: string;
  devices: readonly ManagedDeviceView[];
  homes: ReadonlyMap<string, string>;
  localDeviceId?: string;
  localDevice?: LocalDeviceStatus;
  selected: ReadonlyMap<string, string>;
}
let runtime: DeviceRuntime = {
  userId: "",
  organizationId: "",
  devices: [],
  homes: new Map<string, string>(),
  selected: new Map<string, string>(),
};
const listeners = new Set<() => void>();
export const getDeviceRuntime = () => runtime;
export const subscribeDeviceRuntime = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const emit = () => {
  for (const listener of listeners) listener();
};

export function setDeviceIdentity(userId: string, organizationId = "") {
  if (runtime.userId !== userId) {
    deviceConnections.disconnectAll();
    runtime = {
      userId,
      organizationId,
      devices: [],
      homes: new Map<string, string>(),
      selected: new Map<string, string>(),
    };
  } else if (runtime.organizationId !== organizationId) runtime = { ...runtime, organizationId };
  deviceConnections.setIdentity(platformOrigin(), userId);
  emit();
}

function deviceTarget(
  device: ManagedDeviceView,
  local = runtime.localDevice,
): DeviceConnectionScope | DeviceConnectionTarget {
  const scope = {
    platformOrigin: platformOrigin(),
    userId: runtime.userId,
    deviceId: device.deviceId,
  };
  const routes: DeviceConnectionRoute[] = [];
  if (local?.deviceId === device.deviceId && local.state === "running" && local.endpoint)
    routes.push({
      kind: "local",
      endpoint: local.endpoint,
      bootstrapToken: local.bootstrapToken ?? undefined,
    });
  for (const candidate of device.directEndpoints) {
    if (candidate.kind !== "loopback") routes.push({ kind: "direct", endpoint: candidate.url });
  }
  if (device.relayConnected)
    routes.push({
      kind: "relay",
      endpoint: `${platformOrigin()}/api/v1/devices/${device.deviceId}/relay`,
    });
  const first = routes[0];
  if (!first) return scope;
  return {
    ...scope,
    endpoint: first.endpoint,
    bootstrapToken: first.bootstrapToken,
    routes,
    organizationIds: device.organizationIds,
  };
}

export function syncManagedDevices(userId: string, devices: readonly ManagedDeviceView[]) {
  if (runtime.userId !== userId) return;
  for (const previous of runtime.devices) {
    const next = devices.find((device) => device.deviceId === previous.deviceId);
    const scope = { platformOrigin: platformOrigin(), userId, deviceId: previous.deviceId };
    if (!next || next.revokedAt) deviceConnections.revoke(scope);
    else if (next.runtimeEpoch !== previous.runtimeEpoch) deviceConnections.get(scope)?.close();
    else deviceConnections.reconcile(deviceTarget(next));
  }
  runtime = { ...runtime, devices };
  emit();
}

export function syncLocalDeviceStatus(userId: string, status: LocalDeviceStatus) {
  if (runtime.userId !== userId) return;
  for (const device of runtime.devices) {
    if (device.deviceId === runtime.localDeviceId || device.deviceId === status.deviceId)
      deviceConnections.reconcile(deviceTarget(device, status));
  }
  runtime = { ...runtime, localDevice: status, localDeviceId: status.deviceId ?? undefined };
  emit();
}

export function syncDeviceHomes(userId: string, homes: ReadonlyMap<string, string>) {
  if (runtime.userId !== userId) return;
  runtime = { ...runtime, homes };
  emit();
}

export function selectDevice(organizationId: string, deviceId: string) {
  runtime = { ...runtime, selected: new Map(runtime.selected).set(organizationId, deviceId) };
  emit();
}

export function clearDeviceSession() {
  deviceConnections.disconnectAll();
  runtime = {
    userId: "",
    organizationId: "",
    devices: [],
    homes: new Map<string, string>(),
    selected: new Map<string, string>(),
  };
  emit();
}

export function targetDeviceId(organizationId: string, deviceId?: string, agentId?: string) {
  if (deviceId) return deviceId;
  if (agentId && runtime.homes.has(agentId)) return runtime.homes.get(agentId);
  return (
    runtime.selected.get(organizationId) ??
    runtime.localDeviceId ??
    runtime.devices.find(
      (device) => !device.revokedAt && device.organizationIds.includes(organizationId),
    )?.deviceId
  );
}

export function deviceKeyScope(
  userId: string,
  organizationId: string,
  deviceId?: string,
  agentId?: string,
) {
  return [
    "device",
    platformOrigin(),
    userId,
    organizationId,
    targetDeviceId(organizationId, deviceId, agentId) ?? "unselected",
  ] as const;
}

export type DeviceSelection =
  | { kind: "device"; connection: DeviceConnection; device: ManagedDeviceView }
  | { kind: "unavailable"; message: string; device?: ManagedDeviceView };

/** Every execution target uses the same authenticated Device API pipeline. */
export function resolveDevice(
  organizationId: string,
  deviceId?: string,
  agentId?: string,
): DeviceSelection {
  const id = targetDeviceId(organizationId, deviceId, agentId);
  const device = runtime.devices.find((entry) => entry.deviceId === id);
  if (device?.revokedAt)
    return {
      kind: "unavailable",
      device,
      message: `${device.customName ?? device.reportedName} has been disconnected. Add it again in Settings to reconnect.`,
    };
  if (!id || !device)
    return {
      kind: "unavailable",
      message: "Choose a connected device in Settings to open this content.",
    };
  const name = device.customName ?? device.reportedName;
  const target = deviceTarget(device);
  const current = deviceConnections.get(target);
  const status = current?.getSnapshot().status;
  if (status === "revoked" || status === "unauthorized")
    return {
      kind: "unavailable",
      device,
      message: `${name} is no longer authorized. Review its workspace access in Settings.`,
    };
  if (!device.organizationIds.includes(organizationId))
    return {
      kind: "unavailable",
      device,
      message: `${name} does not have access to this workspace.`,
    };
  if (!("endpoint" in target))
    return {
      kind: "unavailable",
      device,
      message: `${name} is offline or cannot be reached from here. Open Substrate on that device and check its connection.`,
    };
  const connection = deviceConnections.connection(target);
  return { kind: "device", connection, device };
}

export function requireDevice(organizationId: string, deviceId?: string, agentId?: string) {
  const selected = resolveDevice(organizationId, deviceId, agentId);
  if (selected.kind === "unavailable")
    throw new DeviceClientError({
      code: selected.device?.revokedAt ? "revoked" : "offline",
      message: selected.message,
    });
  return selected;
}

export function revokeDeviceConnection(deviceId: string) {
  const scope: DeviceConnectionScope = {
    platformOrigin: platformOrigin(),
    userId: runtime.userId,
    deviceId,
  };
  deviceConnections.revoke(scope);
  runtime = {
    ...runtime,
    devices: runtime.devices.map((device) =>
      device.deviceId === deviceId
        ? { ...device, revokedAt: new Date().toISOString(), online: false, directEndpoints: [] }
        : device,
    ),
  };
  emit();
}

export function disconnectDeviceConnection(deviceId: string, organizationIds?: readonly string[]) {
  deviceConnections
    .get({ platformOrigin: platformOrigin(), userId: runtime.userId, deviceId })
    ?.close();
  if (organizationIds)
    runtime = {
      ...runtime,
      devices: runtime.devices.map((device) =>
        device.deviceId === deviceId
          ? { ...device, organizationIds: [...organizationIds] }
          : device,
      ),
    };
  deviceConnectionChanged();
}

/** Publish terminal connection changes so mounted views stop presenting revoked local data. */
export function deviceConnectionChanged() {
  runtime = { ...runtime };
  emit();
}
