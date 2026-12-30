import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import type {
  AgentQuotaView,
  HarnessAuthAccount,
  HarnessKind,
  QuotaMeter,
} from "@substrate/contracts/harness-runtime";

export type LimitsStatus = Pick<AgentStatusView, "device" | "quota"> & { local?: boolean };

export interface LocalLimits {
  accounts?: HarnessAuthAccount[];
  quota: AgentQuotaView | null;
  refreshFailed?: boolean;
}

export interface LimitsGroup {
  harness: HarnessKind;
  local?: LocalLimits;
  reports: {
    key: string;
    status: LimitsStatus | undefined;
  }[];
}

/** Display the newest snapshot per home desktop. Pool IDs are not account IDs. */
export function limitsGroups(
  agents: Pick<AgentConfiguration, "id" | "harness">[],
  statuses: AgentStatusView[],
  localAgents?: ReadonlySet<string>,
  localLimits?: ReadonlyMap<HarnessKind, LocalLimits>,
): LimitsGroup[] {
  const byAgent = new Map(statuses.map((status) => [status.userAgentId, status]));
  const groups = new Map<HarnessKind, LimitsGroup>();
  for (const agent of agents) {
    const server = byAgent.get(agent.id);
    const harness = server?.harness ?? agent.harness;
    const local = localAgents?.has(agent.id) ? localLimits?.get(harness) : undefined;
    const quota = local?.quota;
    const status: LimitsStatus | undefined = quota ? { local: true, device: null, quota } : server;
    let group = groups.get(harness);
    if (!group) {
      group = { harness, reports: [] };
      groups.set(harness, group);
    }
    if (local) group.local = local;
    const key = quota
      ? "local"
      : (status?.device?.id ?? (status?.quota?.pools.length ? agent.id : "unassigned"));
    const current = group.reports.find((report) => report.key === key);
    if (!current) {
      group.reports.push({ key, status });
    } else if (
      status?.quota?.pools.length &&
      (!current.status?.quota?.pools.length ||
        Date.parse(status.quota.receivedAt) > Date.parse(current.status.quota.receivedAt))
    ) {
      current.status = status;
    }
  }
  for (const group of groups.values()) {
    if (group.reports.length > 1)
      group.reports = group.reports.filter((report) => report.key !== "unassigned");
  }
  return [...groups.values()];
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
