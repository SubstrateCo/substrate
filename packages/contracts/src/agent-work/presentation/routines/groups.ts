import type { AgentRoutineView } from "../../index";

export type RoutineGroup = "needsYou" | "soon" | "later" | "paused" | "ended";
export type RoutineFilter = "all" | "needsYou" | "active" | "paused" | "ended";

export const routineGroupTitles: Record<RoutineGroup, string> = {
  needsYou: "Needs you",
  soon: "Next 24 hours",
  later: "Later",
  paused: "Paused",
  ended: "Ended",
};

export const routineFilterOptions = [
  { value: "all", label: "All" },
  { value: "needsYou", label: "Needs you" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "ended", label: "Ended" },
] as const satisfies readonly { value: RoutineFilter; label: string }[];

const day = 24 * 60 * 60 * 1000;

export const needsApproval = (routine: Pick<AgentRoutineView, "revision" | "approvedRevision">) =>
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
  const next = routine.nextFireAt ? Date.parse(routine.nextFireAt) : Number.NaN;
  return next - now < day ? "soon" : "later";
}

const filterGroups: Record<RoutineFilter, readonly RoutineGroup[]> = {
  all: ["needsYou", "soon", "later", "paused", "ended"],
  needsYou: ["needsYou"],
  active: ["soon", "later"],
  paused: ["paused"],
  ended: ["ended"],
};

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
  return filterGroups[filter]
    .map((group) => ({
      group,
      routines: matches.filter((routine) => routineGroup(routine, now) === group).sort(byNextRun),
    }))
    .filter((entry) => entry.routines.length > 0);
}
