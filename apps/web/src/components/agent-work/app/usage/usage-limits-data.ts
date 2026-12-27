import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessKind, QuotaMeter } from "@substrate/contracts/harness-runtime";

import type { FilterValue } from "@/components/filters";

export type LimitsFilters = FilterValue<"device" | "harness">;
export type LimitsGroupBy = "harness" | "device";

export interface LimitsGroup {
  harness: HarnessKind;
  reports: {
    key: string;
    status: AgentStatusView | undefined;
  }[];
}

export interface DeviceLimitsGroup {
  key: string;
  deviceId: string | null;
  deviceName: string;
  online: boolean;
  reports: {
    harness: HarnessKind;
    status: AgentStatusView | undefined;
  }[];
}

export interface DeviceLimitsSummary {
  totalDevices: number;
  onlineDevices: number;
  warningCount: number;
  exhaustedCount: number;
}

function matchesClause(value: string, clause?: LimitsFilters["device"]) {
  if (!clause?.values.length) return true;
  const matched = clause.values.includes(value);
  return clause.operator === "is not" ? !matched : matched;
}

/** Display the newest snapshot per home desktop. Pool IDs are not account IDs. */
export function limitsGroups(
  agents: Pick<AgentConfiguration, "id" | "harness">[],
  statuses: AgentStatusView[],
  filters: LimitsFilters = {},
): LimitsGroup[] {
  const byAgent = new Map(statuses.map((status) => [status.userAgentId, status]));
  const groups = new Map<HarnessKind, LimitsGroup>();
  for (const agent of agents) {
    const status = byAgent.get(agent.id);
    const harness = status?.harness ?? agent.harness;
    if (!matchesClause(harness, filters.harness)) continue;
    const deviceKey = status?.device?.id ?? "";
    if (!matchesClause(deviceKey, filters.device)) continue;
    let group = groups.get(harness);
    if (!group) {
      group = { harness, reports: [] };
      groups.set(harness, group);
    }
    const key = status?.device?.id ?? (status?.quota ? agent.id : "unassigned");
    const current = group.reports.find((report) => report.key === key);
    if (!current) {
      group.reports.push({ key, status });
    } else if (
      status?.quota &&
      (!current.status?.quota ||
        Date.parse(status.quota.receivedAt) > Date.parse(current.status.quota.receivedAt))
    ) {
      current.status = status;
    }
  }
  return [...groups.values()];
}

/** Group the latest per-harness allowance snapshots by device so users can inspect each machine. */
export function limitsDeviceGroups(
  agents: Pick<AgentConfiguration, "id" | "harness">[],
  statuses: AgentStatusView[],
  filters: LimitsFilters = {},
): DeviceLimitsGroup[] {
  const harnessGroups = limitsGroups(agents, statuses, filters);
  const byDevice = new Map<string, DeviceLimitsGroup>();
  for (const group of harnessGroups) {
    for (const report of group.reports) {
      const device = report.status?.device;
      const key = device?.id ?? report.key;
      let entry = byDevice.get(key);
      if (!entry) {
        entry = {
          key,
          deviceId: device?.id ?? null,
          deviceName: device?.name || "Unassigned device",
          online: Boolean(device?.online),
          reports: [],
        };
        byDevice.set(key, entry);
      }
      entry.reports.push({ harness: group.harness, status: report.status });
    }
  }
  return [...byDevice.values()].sort(
    (a, b) =>
      Number(b.online) - Number(a.online) ||
      Number(b.deviceId !== null) - Number(a.deviceId !== null) ||
      a.deviceName.localeCompare(b.deviceName),
  );
}

/** Summarize device availability and limit warnings across the visible device groups. */
export function summarizeDeviceLimits(
  groups: ReadonlyArray<DeviceLimitsGroup>,
): DeviceLimitsSummary {
  let onlineDevices = 0;
  let warningCount = 0;
  let exhaustedCount = 0;
  for (const group of groups) {
    if (group.online) onlineDevices++;
    for (const { status } of group.reports) {
      for (const pool of status?.quota?.pools ?? []) {
        const poolExhausted = pool.state === "exhausted";
        if (poolExhausted && pool.meters.length === 0) exhaustedCount++;
        for (const meter of pool.meters) {
          const warning = limitsMeterWarning(meter, poolExhausted);
          if (warning === "Limit reached") exhaustedCount++;
          else if (warning === "Near limit") warningCount++;
        }
      }
    }
  }
  return {
    totalDevices: groups.length,
    onlineDevices,
    warningCount,
    exhaustedCount,
  };
}

/** A missing denominator is not a full or empty allowance. Clamp only the visual percentage. */
export function limitsRemainingPercent(meter: QuotaMeter): number | null {
  let percent: number | undefined;
  if (meter.usedPercent !== undefined) percent = 100 - meter.usedPercent;
  else if (meter.limit !== undefined && meter.limit > 0) {
    if (meter.remaining !== undefined) percent = (meter.remaining / meter.limit) * 100;
    else if (meter.used !== undefined) percent = (1 - meter.used / meter.limit) * 100;
  }
  return percent === undefined || !Number.isFinite(percent)
    ? null
    : Math.min(100, Math.max(0, percent));
}

export function limitsResetLabel(resetsAt: string | undefined, now: number): string {
  if (!resetsAt) return "Reset not reported";
  const remaining = Date.parse(resetsAt) - now;
  if (!Number.isFinite(remaining)) return "Reset not reported";
  if (remaining <= 0) return "Reset passed · awaiting report";
  const minutes = Math.ceil(remaining / 60_000);
  if (minutes < 60) return `Resets in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Resets in ${hours}h ${minutes % 60}m`;
  return `Resets in ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function limitsMeterWarning(meter: QuotaMeter, exhausted: boolean): string | null {
  if (exhausted || meter.status === "exceeded") return "Limit reached";
  if (
    meter.status === "warning" ||
    (!meter.status && meter.usedPercent !== undefined && meter.usedPercent >= 90)
  )
    return "Near limit";
  return null;
}
