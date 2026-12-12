import {
  inboxItemMachine,
  maxPendingWakes,
  wakeDedupeKeys,
  wakeMaxDelayMs,
  wakeMinDelayMs,
} from "@substrate/contracts/agent-work";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import { admit } from "../admission/admission";
import { inStates } from "../machine-sql";
import type { ItemRow } from "./items";
import type { SessionRow } from "./sessions";
import { agentWorkItems } from "./work-items.schema";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";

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
  if (delay < wakeMinDelayMs) throw new ValidationError(tooSoon);
  if (delay > wakeMaxDelayMs) throw new ValidationError(tooLate);
  const pending = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(pendingWake(session.userAgentId));
  if (pending.length >= maxPendingWakes) throw new ValidationError(tooMany);
  const [startedByWake] = await db
    .select({
      due: agentWorkItems.availableAt,
      scheduled: agentWorkItems.createdAt,
      chained: sql<boolean>`exists (
      select 1 from ${agentWorkItems} parent
      where parent.turn_id = (agent_work_items.source_ref->>'setInTurnId')::uuid
        and parent.source='self_wake' and parent.user_agent_id=${session.userAgentId}
    )`.as("chained"),
    })
    .from(agentWorkItems)
    .where(and(eq(agentWorkItems.turnId, turnId), eq(agentWorkItems.source, "self_wake")))
    .orderBy(sql`chained desc`)
    .limit(1);
  if (startedByWake) {
    if (startedByWake.chained)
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
          setIn(turnId),
        ),
      )
      .limit(1);
    if (already) throw new ValidationError(oneMore);
    const previousDelay = startedByWake.due.getTime() - startedByWake.scheduled.getTime();
    if (delay < previousDelay * 2)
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
