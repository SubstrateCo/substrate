import type { AgentActivityView, AgentRequestView } from "@substrate/contracts/agent-work";

import { entryTime, queueEntry, turnEntry, type WorkEntry } from "../work-console";

export type RoutineActivityPage = { agentId: string; activity: AgentActivityView }[];
export type RoutineActivityEntry = { agentId: string; entry: WorkEntry };

export function routineActivity(
  pages: readonly RoutineActivityPage[],
  requests: readonly AgentRequestView[],
): RoutineActivityEntry[] {
  const entries = new Map<string, RoutineActivityEntry>();
  for (const page of pages) {
    for (const { agentId, activity } of page) {
      const sessions = new Map(activity.sessions.map((session) => [session.id, session]));
      for (const [turns, history] of [
        [activity.currentTurns, false],
        [activity.turns, true],
      ] as const) {
        for (const turn of turns) {
          if (turn.sessionKind !== "routine" || entries.has(turn.id)) continue;
          entries.set(turn.id, {
            agentId,
            entry: turnEntry(
              turn,
              activity.subjects[turn.id],
              sessions.get(turn.sessionId),
              requests,
              history,
            ),
          });
        }
      }
      for (const queue of activity.queue) {
        const session = sessions.get(queue.sessionId);
        if (session?.kind !== "routine" || !queue.items.length) continue;
        const entry = queueEntry(queue, session);
        entries.set(entry.id, { agentId, entry });
      }
    }
  }
  return [...entries.values()].sort(
    (a, b) =>
      Date.parse(entryTime(b.entry)) - Date.parse(entryTime(a.entry)) ||
      b.entry.id.localeCompare(a.entry.id),
  );
}
