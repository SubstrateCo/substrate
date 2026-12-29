import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import type {
  AgentQuotaView,
  HarnessAuthAccount,
  HarnessKind,
  QuotaMeter,
} from "@substrate/contracts/harness-runtime";

import type { FilterValue } from "@/components/filters";

export type LimitsStatus = Pick<AgentStatusView, "device" | "quota"> & {
  local?: boolean;
  accounts?: HarnessAuthAccount[];
};

export interface LocalLimits {
  accounts?: HarnessAuthAccount[];
  quota: AgentQuotaView | null;
}

export type DeviceLimitsMap = ReadonlyMap<string, ReadonlyMap<HarnessKind, LocalLimits>>;

export type LimitsFilters = FilterValue<"device" | "harness">;
export type LimitsGroupBy = "harness" | "device";

export interface LimitsGroup {
  harness: HarnessKind;
  local?: LocalLimits;
  reports: {
    key: string;
    status: LimitsStatus | undefined;
  }[];
}

export interface DeviceLimitsGroup {
  key: string;
  deviceId: string | null;
  deviceName: string;
  online: boolean;
  reports: {
    harness: HarnessKind;
    status: LimitsStatus | undefined;
    local?: LocalLimits;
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
  localAgents?: ReadonlySet<string>,
  localLimits?: ReadonlyMap<HarnessKind, LocalLimits>,
  filters: LimitsFilters = {},
  deviceLimits?: DeviceLimitsMap,
): LimitsGroup[] {
  const byAgent = new Map(statuses.map((status) => [status.userAgentId, status]));
  const groups = new Map<HarnessKind, LimitsGroup>();
  for (const agent of agents) {
    const server = byAgent.get(agent.id);
    const harness = server?.harness ?? agent.harness;
    if (!matchesClause(harness, filters.harness)) continue;
    const deviceKey = server?.device?.id ?? "";
    if (!matchesClause(deviceKey, filters.device)) continue;

    const deviceLive = server?.device
      ? deviceLimits?.get(server.device.id)?.get(harness)
      : undefined;
    const singleLocal = localAgents?.has(agent.id) ? localLimits?.get(harness) : undefined;
    const local = deviceLive ?? singleLocal;
    const quota = local?.quota;
    let status: LimitsStatus | undefined;
    if (quota) {
      status = {
        local: true,
        device: server?.device ?? null,
        quota,
      };
      if (deviceLive?.accounts) status.accounts = deviceLive.accounts;
    } else if (server) {
      status = deviceLive?.accounts ? { ...server, accounts: deviceLive.accounts } : server;
    }

    let group = groups.get(harness);
    if (!group) {
      group = { harness, reports: [] };
      groups.set(harness, group);
    }
    if (singleLocal) group.local = singleLocal;
    let key = status?.device?.id;
    if (!key) {
      if (quota) key = "local";
      else if (status?.quota?.pools.length) key = agent.id;
      else key = "unassigned";
    }
    const current = group.reports.find((report) => report.key === key);
    if (!current) {
      group.reports.push({ key, status });
    } else if (
      status?.quota?.pools.length &&
      (!current.status?.quota?.pools.length ||
        Date.parse(status.quota.receivedAt) > Date.parse(current.status.quota.receivedAt))
    ) {
      current.status = status;
    } else if (status?.accounts && current.status && !current.status.accounts) {
      current.status = { ...current.status, accounts: status.accounts };
    }
  }
  for (const group of groups.values()) {
    if (group.reports.length > 1)
      group.reports = group.reports.filter((report) => report.key !== "unassigned");
  }
  return [...groups.values()];
}

/** Group the latest per-harness allowance snapshots by device so users can inspect each machine. */
export function limitsDeviceGroups(
  agents: Pick<AgentConfiguration, "id" | "harness">[],
  statuses: AgentStatusView[],
  filters: LimitsFilters = {},
  localAgents?: ReadonlySet<string>,
  localLimits?: ReadonlyMap<HarnessKind, LocalLimits>,
  deviceLimits?: DeviceLimitsMap,
): DeviceLimitsGroup[] {
  const harnessGroups = limitsGroups(
    agents,
    statuses,
    localAgents,
    localLimits,
    filters,
    deviceLimits,
  );
  const byDevice = new Map<string, DeviceLimitsGroup>();
  for (const group of harnessGroups) {
    for (const report of group.reports) {
      const device = report.status?.device;
      const key = device?.id ?? report.key;
      let entry = byDevice.get(key);
      if (!entry) {
        const isLocal = Boolean(report.status?.local && !device);
        entry = {
          key,
          deviceId: device?.id ?? null,
          deviceName: device?.name || (isLocal ? "This desktop" : "Unassigned device"),
          online: Boolean(device?.online || isLocal),
          reports: [],
        };
        byDevice.set(key, entry);
      }
      const item: DeviceLimitsGroup["reports"][number] = {
        harness: group.harness,
        status: report.status,
      };
      if (group.local) item.local = group.local;
      entry.reports.push(item);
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
  const remaining = limitsRemainingPercent(meter);
  if (remaining === 0) return "Limit reached";
  if (meter.status === "warning" || (remaining !== null && remaining <= 10)) return "Near limit";
  return null;
}

export function limitsMeterTone(
  meter: QuotaMeter,
  exhausted: boolean,
): "primary" | "warning" | "destructive" {
  const remaining = limitsRemainingPercent(meter);
  if (exhausted || meter.status === "exceeded" || (remaining !== null && remaining <= 5))
    return "destructive";
  return limitsMeterWarning(meter, exhausted) ? "warning" : "primary";
}
