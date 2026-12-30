export type AgentMetric =
  | { kind: "reviewSubmitted"; reason: "owner" | "work" | "backlog" }
  | { kind: "cooldown" }
  | {
      kind: "evidence";
      considered: number;
      retained: number;
      removedChars: number;
      transcriptChars: number;
      memoryChars: number;
    }
  | { kind: "handoffAvoided" }
  | {
      kind: "automation";
      routineInputs: number;
      overdueRoutineInputs: number;
      subscriptionInputs: number;
      subscriptionEvents: number;
      batchedSubscriptionInputs: number;
    }
  | {
      kind: "turn";
      workload: "memory" | "handoff" | "routine" | "subscription" | "other";
      failed: boolean;
      applied: number | null;
      totalTokens: number | null;
      inputTokens: number | null;
      cachedInputTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
    };

export function recordMetric(
  context: { recordAgentMetric?: (sample: AgentMetric) => void },
  sample: AgentMetric,
): void {
  try {
    context.recordAgentMetric?.(sample);
  } catch {
    // Monitoring must never change agent work.
  }
}
