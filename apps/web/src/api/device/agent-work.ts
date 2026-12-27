import type { TurnEventView } from "@substrate/contracts/agent-work";
import type { DeviceRun } from "@substrate/contracts/device-api";

import { requireDevice, resolveDevice } from "./runtime";
import { agentWorkBridge } from "@/lib/desktop/bridges";

function localBridge() {
  const bridge = agentWorkBridge();
  if (!bridge) throw new Error("Open the device that runs this agent.");
  return bridge;
}

export function deviceWorkAvailable(organizationId: string, deviceId?: string, agentId?: string) {
  return resolveDevice(organizationId, deviceId, agentId).kind !== "unavailable";
}

export const readDeviceUsage = (
  organizationId: string,
  days: 1 | 7 | 30 | 90,
  deviceId?: string,
) => {
  const target = requireDevice(organizationId, deviceId);
  return target.kind === "device"
    ? target.connection.client.usage({ organizationId, days })
    : localBridge().usage({ organizationId, days });
};

export const readHomedAgents = (organizationId: string, deviceId?: string) => {
  const target = requireDevice(organizationId, deviceId);
  return target.kind === "device"
    ? target.connection.client.homedAgents({ organizationId })
    : localBridge().homedAgents();
};

export async function readDeviceRuns(
  organizationId: string,
  turnId: string,
  agentId?: string,
  deviceId?: string,
): Promise<DeviceRun[]> {
  const target = requireDevice(organizationId, deviceId, agentId);
  if (target.kind === "legacy") return localBridge().turnRuns(turnId);
  if (!agentId) throw new Error("The transcript must identify its agent.");
  const entries: DeviceRun[] = [];
  let cursor: string | undefined;
  do {
    const page = await target.connection.client.runs({ organizationId, agentId, turnId, cursor });
    entries.push(...page.entries);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return entries;
}

export async function readDeviceTranscript(
  organizationId: string,
  turnId: string,
  agentId: string | undefined,
  deviceId: string | undefined,
  signal: AbortSignal,
  cached: TurnEventView[] = [],
): Promise<TurnEventView[]> {
  const target = requireDevice(organizationId, deviceId, agentId);
  if (target.kind !== "device" || !agentId)
    throw new Error("The transcript must identify its execution device and agent.");
  let entries = cached;
  // Device v1 transcript cursors are event sequences, as on the native bridge.
  let cursor: string | undefined = cached.length ? String(cached.at(-1)!.seq) : undefined;
  do {
    const page = await target.connection.client.transcripts(
      { organizationId, agentId, turnId, cursor },
      signal,
    );
    signal.throwIfAborted();
    if (page.entries.length) {
      if (entries === cached) entries = cached.concat(page.entries);
      else entries.push(...page.entries);
    }
    if (page.nextCursor === cursor)
      throw new Error("The device transcript cursor did not advance.");
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return entries;
}

export const readDeviceMemory = (organizationId: string, agentId: string, deviceId?: string) => {
  const target = requireDevice(organizationId, deviceId, agentId);
  return target.kind === "device"
    ? target.connection.client.memoryRead({ organizationId, agentId })
    : localBridge().memory.list(agentId);
};
export const updateDeviceMemory = async (
  organizationId: string,
  agentId: string,
  id: string,
  text: string,
  deviceId?: string,
) => {
  const target = requireDevice(organizationId, deviceId, agentId);
  if (target.kind === "device")
    await target.connection.client.memoryUpdate({ organizationId, agentId, id, text });
  else await localBridge().memory.update(id, text);
};
export const deleteDeviceMemory = async (
  organizationId: string,
  agentId: string,
  id: string,
  deviceId?: string,
) => {
  const target = requireDevice(organizationId, deviceId, agentId);
  if (target.kind === "device")
    await target.connection.client.memoryDelete({ organizationId, agentId, id });
  else await localBridge().memory.remove(id);
};
