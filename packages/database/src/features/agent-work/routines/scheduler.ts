import { userAgents } from "../../../core/actors/user-agents.schema";
import { commit, effectsFor, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { admit } from "../admission/admission";
import { limitedNextFire, runnableRoutine } from "./limits";
import { agentRoutines } from "./routines.schema";
import { dueOccurrence } from "./schedule";
import { and, eq, isNotNull, isNull, lte } from "drizzle-orm";

const routineFireLimit = 100;

const ownerAgent = eq(userAgents.id, agentRoutines.userAgentId);

function dueRoutine(now: Date) {
  return and(
    runnableRoutine(now),
    isNotNull(agentRoutines.nextFireAt),
    lte(agentRoutines.nextFireAt, now),
    eq(userAgents.enabled, true),
    isNull(userAgents.deletedAt),
  );
}

export async function fireDueRoutines(
  db: DatabaseExecutor,
  now = new Date(),
  limit = routineFireLimit,
) {
  const due = await db
    .select({ routine: agentRoutines })
    .from(agentRoutines)
    .innerJoin(userAgents, ownerAgent)
    .where(dueRoutine(now))
    .orderBy(agentRoutines.nextFireAt)
    .limit(limit)
    .for("update", { of: agentRoutines, skipLocked: true });
  let fired = 0;
  for (const { routine } of due) {
    const { occurrence, nextFireAt } = dueOccurrence(
      routine.cron,
      routine.timezone,
      routine.nextFireAt!,
      now,
    );
    const { items, hints } = await admit(
      db,
      [
        {
          type: "routine",
          agent: {
            organizationId: routine.organizationId,
            userAgentId: routine.userAgentId,
            agentActorEntityId: routine.agentActorEntityId,
            ownerUserId: routine.ownerUserId,
          },
          routine: {
            id: routine.id,
            revision: routine.revision,
            prompt: routine.prompt,
            destination: {
              conversationId: routine.destinationConversationId,
              threadId: routine.destinationThreadId,
            },
          },
          scheduledAt: occurrence.toISOString(),
        },
      ],
      now,
    );
    for (const hint of hints) effectsFor(db).hint(hint);
    await db
      .update(agentRoutines)
      .set({ lastFiredAt: occurrence, nextFireAt: limitedNextFire(nextFireAt, routine, now) })
      .where(and(eq(agentRoutines.id, routine.id), eq(agentRoutines.revision, routine.revision)));
    fired += items.length;
  }
  return fired;
}

/** When the earliest runnable routine is next due, or null when none is scheduled. */
export async function nextRoutineFireAt(db: DatabaseExecutor, now = new Date()) {
  const [next] = await db
    .select({ at: agentRoutines.nextFireAt })
    .from(agentRoutines)
    .innerJoin(userAgents, ownerAgent)
    .where(
      and(
        runnableRoutine(now),
        isNotNull(agentRoutines.nextFireAt),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
      ),
    )
    .orderBy(agentRoutines.nextFireAt)
    .limit(1);
  return next?.at ?? null;
}

/**
 * Fires due routines for every owner. Trusted: the server's periodic worker runs it. Returns how
 * many routine items it queued, and the hints to publish after commit.
 */
export async function fireRoutines(
  db: DatabaseExecutor,
  now = new Date(),
): Promise<Committed<number>> {
  // Most ticks find nothing: a read without locks spares them the transaction.
  const [any] = await db
    .select({ id: agentRoutines.id })
    .from(agentRoutines)
    .innerJoin(userAgents, ownerAgent)
    .where(dueRoutine(now))
    .limit(1);
  if (!any) return { result: 0, hints: [] };
  return commit(db, (tx) => fireDueRoutines(tx, now));
}
