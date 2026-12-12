import type { DatabaseExecutor } from "../../../core/executor";
import { agentRoutines } from "./routines.schema";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";

type Limits = { expiresAt: Date | null; maxRuns: number | null; runsStarted: number };

function routineEnded(routine: Limits, now: Date) {
  return (
    (routine.expiresAt !== null && routine.expiresAt <= now) ||
    (routine.maxRuns !== null && routine.runsStarted >= routine.maxRuns)
  );
}

export function limitedNextFire(next: Date | null, routine: Limits, now: Date) {
  if (routineEnded(routine, now)) return null;
  return next && routine.expiresAt && next >= routine.expiresAt ? null : next;
}

export function runnableRoutine(now: Date) {
  return and(
    eq(agentRoutines.enabled, true),
    sql`${agentRoutines.approvedRevision} = ${agentRoutines.revision}`,
    or(isNull(agentRoutines.expiresAt), gt(agentRoutines.expiresAt, now)),
    or(isNull(agentRoutines.maxRuns), lt(agentRoutines.runsStarted, agentRoutines.maxRuns)),
  );
}

export async function reserveRoutineRun(
  db: DatabaseExecutor,
  routineId: string,
  userAgentId: string,
  revision: number,
  scheduledAt: string,
  now: Date,
) {
  const [row] = await db
    .update(agentRoutines)
    .set({
      runsStarted: sql`${agentRoutines.runsStarted} + 1`,
      nextFireAt: sql`CASE WHEN ${agentRoutines.maxRuns} IS NOT NULL AND ${agentRoutines.runsStarted} + 1 >= ${agentRoutines.maxRuns} THEN NULL ELSE ${agentRoutines.nextFireAt} END`,
      updatedAt: now,
    })
    .where(
      and(
        eq(agentRoutines.id, routineId),
        eq(agentRoutines.userAgentId, userAgentId),
        eq(agentRoutines.revision, revision),
        or(isNull(agentRoutines.lastFiredAt), eq(agentRoutines.lastFiredAt, new Date(scheduledAt))),
        or(isNull(agentRoutines.nextFireAt), gt(agentRoutines.nextFireAt, now)),
        runnableRoutine(now),
      ),
    )
    .returning();
  return row;
}
