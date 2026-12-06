import type { SkillPackages } from "@substrate/contracts/harness-runtime";

const hour = 60 * 60 * 1000;
const day = 24 * hour;

/** When a scheduled update is next due, or null when updates are manual. */
export function nextSkillUpdateAt(state: SkillPackages["updates"]) {
  if (state.frequency === "manual") return null;
  // A failed run waits at least an hour; success follows the selected cadence.
  return Math.max(
    state.lastAttemptAt === null ? -Infinity : state.lastAttemptAt + hour,
    state.lastSuccessAt === null
      ? -Infinity
      : state.lastSuccessAt + day * (state.frequency === "weekly" ? 7 : 1),
  );
}

export function skillUpdateDue(state: SkillPackages["updates"], now: number) {
  const next = nextSkillUpdateAt(state);
  return next !== null && now >= next;
}
