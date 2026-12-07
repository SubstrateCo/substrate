import { queryKeys, type QueryScope } from "@/queries/keys";

/**
 * Agent work read over HTTP, under the workspace's `agent-work` key. Realtime `agent-work` hints
 * refresh these keys only; nothing else lives under them.
 */
export const agentWorkKeys = {
  all: (scope: QueryScope) => queryKeys.agentWork(scope),
  status: (scope: QueryScope) => [...queryKeys.agentWork(scope), "status"] as const,
  conversation: (scope: QueryScope, conversationId: string) =>
    [...queryKeys.agentWork(scope), "conversation", conversationId] as const,
  turn: (scope: QueryScope, turnId: string) =>
    [...queryKeys.agentWork(scope), "turn", turnId] as const,
  activity: (scope: QueryScope, agentId: string) =>
    [...queryKeys.agentWork(scope), "activity", agentId] as const,
  routines: (scope: QueryScope, agentId: string) =>
    [...queryKeys.agentWork(scope), "routines", agentId] as const,
  subscriptions: (scope: QueryScope, agentId: string) =>
    [...queryKeys.agentWork(scope), "subscriptions", agentId] as const,
  routineOverview: (scope: QueryScope, agentIds: readonly string[], since?: string) =>
    [
      ...queryKeys.agentWork(scope),
      "routine-overview",
      [...agentIds].sort(),
      since ?? null,
    ] as const,
  /** The views a turn's own progress changes: not Needs you, routines or subscriptions. */
  activityViews: (scope: QueryScope) =>
    (["status", "conversation", "activity", "turn"] as const).map(
      (view) => [...queryKeys.agentWork(scope), view] as const,
    ),
};
