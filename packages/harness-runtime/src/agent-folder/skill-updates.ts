import type { SkillPackages } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";

const { retryMs, dailyIntervalMs, weeklyIntervalMs } = runtimeLimits.skills;

/** When a scheduled update is next due, or null when updates are manual. */
export function nextSkillUpdateAt(state: SkillPackages["updates"]) {
  if (state.frequency === "manual") return null;
  // A failed run waits at least an hour; success follows the selected cadence.
  return Math.max(
    state.lastAttemptAt === null ? -Infinity : state.lastAttemptAt + retryMs,
    state.lastSuccessAt === null
      ? -Infinity
      : state.lastSuccessAt + (state.frequency === "weekly" ? weeklyIntervalMs : dailyIntervalMs),
  );
}

export function skillUpdateDue(state: SkillPackages["updates"], now: number) {
  const next = nextSkillUpdateAt(state);
  return next !== null && now >= next;
}
