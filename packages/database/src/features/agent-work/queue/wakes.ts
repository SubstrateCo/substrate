import {
  inboxItemMachine,
  maxPendingWakes,
  wakeDedupeKeys,
  wakeMaxDelayMs,
  wakeMinDelayMs,
} from "@substrate/contracts/agent-work";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import { activeLineage, automaticAncestors, liveParent } from "../admission/activity";
import { admit } from "../admission/admission";
import { exhausted } from "../admission/goal-budget";
import { currentTaskScope } from "../admission/task-scope";
import { inStates } from "../machine-sql";
import { agentTurns } from "../turns/turns.schema";
import type { ItemRow } from "./items";
import type { SessionRow } from "./sessions";
import { agentWorkItems } from "./work-items.schema";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";

const tooSoon = "A wake must be at least 1 minute ahead. Do the work in this turn instead.";
const tooLate = "A wake can be at most 30 days ahead. For later or repeating work, use a routine.";
const tooMany = `At most ${maxPendingWakes} wakes wait at a time. Cancel one with cancel_wake, or use a routine for repeating work.`;
const oneMore =
  "A turn that a wake started can set one more wake. For work that repeats, ask your owner for a routine.";

const pendingWake = (userAgentId: string) =>
  and(
    eq(agentWorkItems.userAgentId, userAgentId),
    eq(agentWorkItems.source, "self_wake"),
    eq(agentWorkItems.status, "pending"),
  );

const setIn = (turnId: string) => sql`${agentWorkItems.sourceRef}->>'setInTurnId' = ${turnId}`;

/** A recovery of a timer check is still the same check. Several timers batched
 * into one turn count once, using the longest delay for the next backoff. */
export async function wakeHistory(db: DatabaseExecutor, turnId: string, sessionId: string) {
  const rows = await db
    .select({
      turnId: agentWorkItems.turnId,
      delay: sql<number>`max(extract(epoch from (${agentWorkItems.availableAt}-${agentWorkItems.createdAt}))*1000)::float8`,
    })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.sessionId, sessionId),
        eq(agentWorkItems.source, "self_wake"),
        inArray(agentWorkItems.status, ["submitted", "consumed", "uncertain"]),
        sql`${agentWorkItems.turnId} in (
          ${automaticAncestors(sql`${turnId}`, sql`${sessionId}::uuid`)}
          select id from ancestors
        )`,
      ),
    )
    .groupBy(agentWorkItems.turnId)
    .limit(2);
  return rows;
}

/**
 * Sets a wake for the agent in the session of its live turn. A turn that a wake started sets at
 * most one more, so that wakes cannot multiply without the owner.
 */
export async function setWake(
  db: DatabaseExecutor,
  session: SessionRow,
  turnId: string,
  input: { requestId: string; at: Date; note: string },
  now = new Date(),
): Promise<ItemRow> {
  if (session.kind === "memory") throw new ValidationError("Memory reviews cannot set wakes.");
  const delay = input.at.getTime() - now.getTime();
  if (!Number.isFinite(delay) || delay < wakeMinDelayMs) throw new ValidationError(tooSoon);
  if (delay > wakeMaxDelayMs) throw new ValidationError(tooLate);
  const [parent] = await db
    .select({ id: agentTurns.id })
    .from(agentTurns)
    .innerJoin(userAgents, eq(userAgents.id, agentTurns.userAgentId))
    .where(
      and(
        eq(agentTurns.id, turnId),
        eq(agentTurns.sessionId, session.id),
        eq(agentTurns.userAgentId, session.userAgentId),
        eq(userAgents.enabled, true),
        inArray(agentTurns.status, ["running", "waiting"]),
        sql`not ${exhausted(agentTurns.sessionId)}`,
        currentTaskScope(agentTurns.sessionId),
        liveParent(agentTurns.sessionId),
        activeLineage(agentTurns.id, agentTurns.sessionId),
      ),
    );
  if (!parent) throw new ValidationError("This turn no longer has an active goal.");
  const pending = await db.select().from(agentWorkItems).where(pendingWake(session.userAgentId));
  const replay = pending.find(
    (item) => item.dedupeKey === wakeDedupeKeys.selfWake(input.requestId),
  );
  if (replay?.sourceRef.source === "self_wake" && replay.sourceRef.setInTurnId === turnId)
    return replay;
  if (pending.length >= maxPendingWakes) throw new ValidationError(tooMany);
  const [startedByWake, chained] = await wakeHistory(db, turnId, session.id);
  if (startedByWake) {
    if (chained)
      throw new ValidationError(
        "This follow-up has already run. Ask your owner for a routine to repeat it.",
      );
    const [already] = await db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.userAgentId, session.userAgentId),
          eq(agentWorkItems.source, "self_wake"),
          sql`(${agentWorkItems.sourceRef}->>'setInTurnId')::uuid in (
            ${automaticAncestors(sql`${turnId}`, sql`${session.id}::uuid`, true)}
            select id from ancestors
          )`,
        ),
      )
      .limit(1);
    if (already) throw new ValidationError(oneMore);
    if (delay < startedByWake.delay * 2)
      throw new ValidationError(
        "Space a follow-up check at least twice as far apart as the previous check. Use a subscription if you can wait for an event.",
      );
  }
  const { items, hints } = await admit(
    db,
    [
      {
        type: "wake",
        session,
        requestId: input.requestId,
        setInTurnId: turnId,
        note: input.note,
        at: input.at,
      },
    ],
    now,
  );
  for (const hint of hints) effectsFor(db).hint(hint);
  if (items[0]) return items[0];
  const [existing] = await db
    .select()
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.userAgentId, session.userAgentId),
        eq(agentWorkItems.sessionId, session.id),
        setIn(turnId),
        eq(agentWorkItems.dedupeKey, wakeDedupeKeys.selfWake(input.requestId)),
      ),
    );
  if (!existing) throw new ValidationError("The wake was not saved. Try again.");
  return existing;
}

export function pendingWakes(db: DatabaseExecutor, userAgentId: string) {
  return db
    .select()
    .from(agentWorkItems)
    .where(pendingWake(userAgentId))
    .orderBy(asc(agentWorkItems.availableAt), asc(agentWorkItems.id));
}

/** Drops a pending wake. Returns false when the wake already ran or was cancelled. */
export async function cancelWake(db: DatabaseExecutor, where: SQL | undefined) {
  const cancelled = await db
    .update(agentWorkItems)
    .set({ status: inboxItemMachine.events.drop.to, reason: "wake_cancelled" })
    .where(
      and(
        where,
        eq(agentWorkItems.source, "self_wake"),
        eq(agentWorkItems.status, "pending"),
        inStates(agentWorkItems.status, inboxItemMachine.from("drop")),
      ),
    )
    .returning({ id: agentWorkItems.id });
  return cancelled.length > 0;
}
