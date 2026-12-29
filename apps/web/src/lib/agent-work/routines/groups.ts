import type { AgentRoutineView, RoutineApprovalState } from "@substrate/contracts/agent-work";

export type RoutineGroup = "needsYou" | "active" | "paused" | "ended";
export type RoutineFilter = "all" | RoutineGroup;

export const needsApproval = (routine: RoutineApprovalState) =>
  routine.approvedRevision !== routine.revision;

export const routineEnded = (
  routine: Pick<AgentRoutineView, "expiresAt" | "maxRuns" | "runsStarted">,
  now: number,
) =>
  (routine.expiresAt !== null && Date.parse(routine.expiresAt) <= now) ||
  (routine.maxRuns !== null && routine.runsStarted >= routine.maxRuns);

function routineGroup(routine: AgentRoutineView, now: number): RoutineGroup {
  if (routineEnded(routine, now)) return "ended";
  if (needsApproval(routine)) return "needsYou";
  if (!routine.enabled) return "paused";
  return "active";
}

const groups: RoutineGroup[] = ["needsYou", "active", "paused", "ended"];

function byNextRun(a: AgentRoutineView, b: AgentRoutineView) {
  const next = (routine: AgentRoutineView) =>
    routine.nextFireAt ? Date.parse(routine.nextFireAt) : Number.POSITIVE_INFINITY;
  return next(a) - next(b) || a.name.localeCompare(b.name);
}

export function groupRoutines(
  routines: readonly AgentRoutineView[],
  { now, query = "", filter = "all" }: { now: number; query?: string; filter?: RoutineFilter },
) {
  const needle = query.trim().toLowerCase();
  const matches = routines.filter(
    (routine) =>
      !needle ||
      routine.name.toLowerCase().includes(needle) ||
      routine.prompt.toLowerCase().includes(needle),
  );
  return (filter === "all" ? groups : [filter])
    .map((group) => ({
      group,
      routines: matches.filter((routine) => routineGroup(routine, now) === group).sort(byNextRun),
    }))
    .filter((entry) => entry.routines.length > 0);
}
