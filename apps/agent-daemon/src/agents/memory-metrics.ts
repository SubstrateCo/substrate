import type { AgentMetric } from "@substrate/agent-host";

import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";

export const memoryMetricsIntervalMs = 15 * 60_000;
const minimumSamples = 10;
const max = Number.MAX_SAFE_INTEGER;
const workloads = ["memory", "handoff", "routine", "subscription", "other"] as const;
const reasons = ["owner", "work", "backlog"] as const;
const usageFields = [
  "totalTokens",
  "inputTokens",
  "cachedInputTokens",
  "outputTokens",
  "reasoningTokens",
] as const;
const evidenceFields = [
  "considered",
  "retained",
  "removedChars",
  "transcriptChars",
  "memoryChars",
] as const;
const automationFields = [
  "routineInputs",
  "overdueRoutineInputs",
  "subscriptionInputs",
  "subscriptionEvents",
  "batchedSubscriptionInputs",
] as const;

type Aggregate = Record<string, number>;
function add(group: Aggregate, key: string, value = 1) {
  group[key] = Math.min(max, (group[key] ?? 0) + value);
}
function addValue(group: Aggregate, key: string, value: number | null) {
  group[`${key}Samples`] ??= 0;
  if (value === null || !Number.isSafeInteger(value) || value < 0) return;
  add(group, key, value);
  add(group, `${key}Samples`);
}
/** Account-local fixed aggregates. No individual samples survive this call. */
export function createMemoryMetrics(options: {
  log: DiagnosticLog;
  every: (callback: () => void, milliseconds: number) => () => void;
}) {
  const groups: Record<string, Aggregate> = {};
  let closed = false;
  const cancel = options.every(() => {
    if (closed) return;
    for (const [name, group] of Object.entries(groups)) {
      if ((group.samples ?? 0) < minimumSamples) continue;
      const fields = { ...group };
      fields.version = 1;
      for (const key of [...usageFields, ...evidenceFields, ...automationFields, "applied"]) {
        if ((group[`${key}Samples`] ?? 0) < minimumSamples) delete fields[key];
      }
      options.log(name, fields);
      delete groups[name];
    }
  }, memoryMetricsIntervalMs);
  const group = (name: string) => (groups[name] ??= { samples: 0 });

  return {
    record: (sample: AgentMetric) => {
      if (closed) return;
      switch (sample.kind) {
        case "reviewSubmitted": {
          if (!reasons.includes(sample.reason)) return;
          add(group(`agent-review-${sample.reason}-aggregate`), "samples");
          break;
        }
        case "cooldown":
        case "handoffAvoided":
          add(
            group(
              sample.kind === "cooldown"
                ? "agent-cooldown-aggregate"
                : "agent-handoff-avoided-aggregate",
            ),
            "samples",
          );
          break;
        case "evidence": {
          const target = group("agent-evidence-aggregate");
          add(target, "samples");
          for (const key of evidenceFields) addValue(target, key, sample[key]);
          break;
        }
        case "automation": {
          const target = group("agent-automation-aggregate");
          add(target, "samples");
          for (const key of automationFields) addValue(target, key, sample[key]);
          break;
        }
        case "turn": {
          if (!workloads.includes(sample.workload)) return;
          const target = group(`agent-turn-${sample.workload}-aggregate`);
          target.failedSamples ??= 0;
          target.succeededSamples ??= 0;
          add(target, "samples");
          add(target, sample.failed ? "failedSamples" : "succeededSamples");
          addValue(target, "applied", sample.applied);
          for (const key of usageFields) addValue(target, key, sample[key]);
          break;
        }
      }
    },
    close() {
      if (closed) return;
      closed = true;
      cancel();
      for (const name of Object.keys(groups)) delete groups[name];
    },
  };
}
