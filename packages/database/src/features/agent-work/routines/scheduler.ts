import { userAgents } from "../../../core/actors/user-agents.schema";
import { commit, effectsFor, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { admitEffect } from "../admission/admission";
import { runWorkflow, step, type WorkFailure } from "../workflow";
import { limitedNextFire, runnableRoutine } from "./limits";
import { agentRoutines } from "./routines.schema";
import { dueOccurrence } from "./schedule";
import { and, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { Effect } from "effect";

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

export function fireDueRoutines(db: DatabaseExecutor, now = new Date(), limit = routineFireLimit) {
  return runWorkflow(queueDueRoutines(db, now, limit));
}

const queueDueRoutines = Effect.fn("queueDueRoutines")(function* (
  db: DatabaseExecutor,
  now: Date,
  limit: number,
) {
  const due = yield* step(() =>
    db
      .select({ routine: agentRoutines })
      .from(agentRoutines)
      .innerJoin(userAgents, ownerAgent)
      .where(dueRoutine(now))
      .orderBy(agentRoutines.nextFireAt)
      .limit(limit)
      .for("update", { of: agentRoutines, skipLocked: true }),
  );
  let fired = 0;
  for (const { routine } of due) {
    const { occurrence, nextFireAt } = dueOccurrence(
      routine.cron,
      routine.timezone,
      routine.nextFireAt!,
      now,
    );
    const { items, hints } = yield* admitEffect(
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
    yield* step(() =>
      db
        .update(agentRoutines)
        .set({ lastFiredAt: occurrence, nextFireAt: limitedNextFire(nextFireAt, routine, now) })
        .where(and(eq(agentRoutines.id, routine.id), eq(agentRoutines.revision, routine.revision))),
    );
    fired += items.length;
  }
  return fired;
});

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
export function fireRoutines(db: DatabaseExecutor, now = new Date()): Promise<Committed<number>> {
  return runWorkflow(scheduleRoutines(db, now));
}

const scheduleRoutines = Effect.fn("scheduleRoutines")(function* (
  db: DatabaseExecutor,
  now: Date,
): Effect.fn.Return<Committed<number>, WorkFailure> {
  const [any] = yield* step(() =>
    db
      .select({ id: agentRoutines.id })
      .from(agentRoutines)
      .innerJoin(userAgents, ownerAgent)
      .where(dueRoutine(now))
      .limit(1),
  );
  if (!any) return { result: 0, hints: [] };
  return yield* step(() => commit(db, (tx) => fireDueRoutines(tx, now)));
});
