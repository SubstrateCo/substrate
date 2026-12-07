import type { AgentActivityView, AgentRequestView } from "../../index";
import { entryTime, queueEntry, turnEntry, type WorkEntry } from "../work-console";

export type RoutineActivityPage = { agentId: string; activity: AgentActivityView }[];
/** Where each agent's routine runs continue. Agents with no more runs are left out. */
export type RoutineCursor = { agentId: string; cursor: string | undefined }[];

/** One page of routine runs: every agent from the start, or each agent from its cursor. */
export function loadRoutinePage<A>(
  agentIds: readonly string[],
  cursors: RoutineCursor | undefined,
  load: (agentId: string, cursor: string | undefined) => Promise<A>,
) {
  return Promise.all(
    (cursors ?? agentIds.map((agentId) => ({ agentId, cursor: undefined }))).map(
      async ({ agentId, cursor }) => ({ agentId, activity: await load(agentId, cursor) }),
    ),
  );
}

/**
 * The routine runs a page shows: current work from the first page, then past runs from the shown
 * page. History pages load by cursor, so a page index past the loaded pages shows the last one.
 */
export function routineOverviewEntries(
  pages: readonly RoutineActivityPage[],
  pageIndex: number,
  requests: readonly AgentRequestView[],
) {
  const index = Math.min(pageIndex, Math.max(pages.length - 1, 0));
  const page = pages.at(index);
  const current = routineActivity(pages[0] ? [pages[0]] : [], requests).filter(
    ({ entry }) => entry.group !== "History",
  );
  const history = routineActivity(page ? [page] : [], requests).filter(
    ({ entry }) => entry.group === "History",
  );
  return { pageIndex: index, page, history, entries: [...current, ...history] };
}

/** The runs of the chosen agent whose subject or agent name contains the search. */
export function visibleRoutineEntries(
  entries: readonly RoutineActivityEntry[],
  agents: readonly { id: string; name: string }[],
  agentId: string,
  search: string,
) {
  const needle = search.trim().toLowerCase();
  return entries.filter(({ agentId: id, entry }) => {
    const agent = agents.find((item) => item.id === id);
    return (
      (agentId === "all" || id === agentId) &&
      (!needle || `${entry.subject} ${agent?.name ?? ""}`.toLowerCase().includes(needle))
    );
  });
}

/** The cursor of the next routine page, or undefined when no agent has more runs. */
export function nextRoutineCursor(
  page: readonly { agentId: string; activity: { nextCursor?: string | null } }[],
): RoutineCursor | undefined {
  const next = page.flatMap(({ agentId, activity }) =>
    activity.nextCursor ? [{ agentId, cursor: activity.nextCursor }] : [],
  );
  return next.length ? next : undefined;
}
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
