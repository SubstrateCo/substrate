import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessKind, QuotaMeter } from "@substrate/contracts/harness-runtime";

export interface LimitsGroup {
  harness: HarnessKind;
  reports: {
    key: string;
    status: AgentStatusView | undefined;
  }[];
}

/** Display the newest snapshot per home desktop. Pool IDs are not account IDs. */
export function limitsGroups(
  agents: Pick<AgentConfiguration, "id" | "harness">[],
  statuses: AgentStatusView[],
): LimitsGroup[] {
  const byAgent = new Map(statuses.map((status) => [status.userAgentId, status]));
  const groups = new Map<HarnessKind, LimitsGroup>();
  for (const agent of agents) {
    const status = byAgent.get(agent.id);
    const harness = status?.harness ?? agent.harness;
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
