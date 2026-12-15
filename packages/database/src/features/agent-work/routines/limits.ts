import type { DatabaseExecutor } from "../../../core/executor";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentTurns } from "../turns/turns.schema";
import { agentRoutines } from "./routines.schema";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";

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
    sql`(${agentRoutines.maxRuns} is null or ${agentRoutines.runsStarted} + (
      select count(*) from ${agentWorkItems} pending
      left join ${agentTurns} started on started.id=pending.turn_id
      where pending.user_agent_id=${agentRoutines.userAgentId}
        and pending.source='routine' and pending.source_ref->>'routineId'=${agentRoutines.id}::text
        and pending.status in ('pending','confirmed_unconsumed','submitted')
        and (pending.turn_id is null or
          (started.started_at is null and started.attempt=1 and started.recoveries=0))
    ) < ${agentRoutines.maxRuns})`,
  );
}

/** Start accounting cannot revoke a prompt that has already been admitted. */
export async function recordRoutineStart(
  db: DatabaseExecutor,
  routineId: string,
  userAgentId: string,
  now: Date,
) {
  await db
    .update(agentRoutines)
    .set({
      runsStarted: sql`${agentRoutines.runsStarted} + 1`,
      nextFireAt: sql`CASE WHEN ${agentRoutines.maxRuns} IS NOT NULL AND ${agentRoutines.runsStarted} + 1 >= ${agentRoutines.maxRuns} THEN NULL ELSE ${agentRoutines.nextFireAt} END`,
      updatedAt: now,
    })
    .where(and(eq(agentRoutines.id, routineId), eq(agentRoutines.userAgentId, userAgentId)));
}
