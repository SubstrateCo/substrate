import { useSyncExternalStore } from "react";

import { getDeviceRuntime, resolveDevice, subscribeDeviceRuntime } from "@/api/device/runtime";

export function useDeviceRuntime() {
  return useSyncExternalStore(subscribeDeviceRuntime, getDeviceRuntime, getDeviceRuntime);
}

export function useDeviceTarget(organizationId: string, deviceId?: string, agentId?: string) {
  useDeviceRuntime();
  return resolveDevice(organizationId, deviceId, agentId);
}
