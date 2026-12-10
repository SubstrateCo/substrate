import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { groupRoutines, type RoutineFilter } from "./groups";

const pageSize = 10;

export function routinePage(
  routines: readonly AgentRoutineView[],
  options: { now: number; query?: string; filter?: RoutineFilter; pageIndex: number },
) {
  const groups = groupRoutines(routines, options);
  const total = groups.reduce((sum, group) => sum + group.routines.length, 0);
  const pageCount = Math.ceil(total / pageSize);
  const pageIndex = Math.max(0, Math.min(options.pageIndex, pageCount - 1));
  const start = pageIndex * pageSize;
  let offset = 0;
  return {
    total,
    pageIndex,
    pageCount,
    start,
    end: Math.min(start + pageSize, total),
    groups: groups.flatMap((group) => {
      const items = group.routines.slice(
        Math.max(0, start - offset),
        Math.max(0, start + pageSize - offset),
      );
      offset += group.routines.length;
      return items.length ? [{ ...group, routines: items }] : [];
    }),
  };
}
