import {
  turnMachine,
  type TurnAttentionReason,
  type TurnInterruption,
  type TurnOutcome,
} from "@substrate/contracts/agent-work";
import type { HostFinishInput, HostFinishResult } from "@substrate/contracts/agent-work/control";
import type { Usage } from "@substrate/contracts/harness-runtime";

import type { DatabaseExecutor } from "../../../../core/executor";
import { admit } from "../../admission/admission";
import { usageCharge } from "../../admission/goal-budget";
import { trackTurnFinished } from "../../analytics";
import { inStates } from "../../machine-sql";
import { claimableStatuses, setItemStatus } from "../../queue/items";
import { setSessionStatus, type SessionRow } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { liveStatuses, type TurnRow } from "../held-turn";
import { and, desc, eq, inArray, ne, isNotNull } from "drizzle-orm";

export interface FinishTurnInput {
  status: HostFinishInput["status"];
  outcome?: TurnOutcome | null;
  error?: string | null;
  attentionReason?: TurnAttentionReason | null;
  interruption?: TurnInterruption | null;
  consumedItemIds?: string[];
  stillQueuedItemIds?: string[];
  usage?: Usage | null;
  resume?: string;
}

const finishEvents = {
  completed: "complete",
  cancelled: "cancel",
  interrupted: "interrupt",
  needs_attention: "needAttention",
  failed: "fail",
} as const satisfies Record<FinishTurnInput["status"], keyof typeof turnMachine.events>;

export const noLease = { leaseDeviceId: null, leaseExpiresAt: null };

export async function finishTurn(
  db: DatabaseExecutor,
  turn: TurnRow,
  input: FinishTurnInput,
  deviceId: string | null,
  now: Date,
  /** The turn's session, when the caller read it with the turn. */
  known?: { session: SessionRow | null },
) {
  if (!liveStatuses.includes(turn.status)) return undefined;
  const session =
    known?.session ??
    (await db.select().from(agentSessions).where(eq(agentSessions.id, turn.sessionId)))[0];
  const memory = session?.kind === "memory";
  if (memory) {
    input = { ...input, resume: undefined };
    await db
      .update(agentTurns)
      .set({ status: turnMachine.events.settleFailed.to })
      .where(
        and(
          eq(agentTurns.sessionId, turn.sessionId),
          ne(agentTurns.id, turn.id),
          inStates(agentTurns.status, turnMachine.from("settleFailed")),
        ),
      );
    if (input.status === "failed" || input.status === "needs_attention") {
      const previous = await db
        .select({ status: agentTurns.status })
        .from(agentTurns)
        .where(
          and(
            eq(agentTurns.sessionId, turn.sessionId),
            ne(agentTurns.id, turn.id),
            isNotNull(agentTurns.finishedAt),
          ),
        )
        .orderBy(desc(agentTurns.finishedAt), desc(agentTurns.id))
        .limit(2);
      const attention = previous.length === 2 && previous.every((row) => row.status === "failed");
      input = {
        ...input,
        status: attention ? "needs_attention" : "failed",
        attentionReason: attention ? "failed" : null,
      };
    }
  }
  const items = await db
    .select()
    .from(agentWorkItems)
    .where(and(eq(agentWorkItems.turnId, turn.id), eq(agentWorkItems.status, "submitted")));
  const consumed = new Set(input.consumedItemIds ?? []);
  const queued = new Set(input.stillQueuedItemIds ?? []);
  const keep = input.status === "needs_attention" && !memory;
  const settle: Omit<HostFinishResult, "status"> = {
    consumed: [],
    requeued: [],
    uncertain: [],
  };
  const passiveQueued: string[] = [];
  for (const item of items) {
    if (!item.steered) {
      if (!keep) settle.consumed.push(item.id);
    } else if (consumed.has(item.id)) settle.consumed.push(item.id);
    else if (queued.has(item.id)) {
      if (item.source === "thread_context") passiveQueued.push(item.id);
      else settle.requeued.push(item.id);
    } else settle.uncertain.push(item.id);
  }
  const event = settle.uncertain.length && !keep ? "needAttention" : finishEvents[input.status];
  const status = turnMachine.events[event].to;
  const ended = await db
    .update(agentTurns)
    .set({
      status,
      outcome: input.outcome ?? null,
      error: input.error ?? null,
      attentionReason:
        settle.uncertain.length && !keep ? "uncertain_input" : (input.attentionReason ?? null),
      interruption: input.interruption ?? turn.interruption,
      usage: input.usage ?? turn.usage,
      finishedAt: now,
      ...noLease,
    })
    .where(and(eq(agentTurns.id, turn.id), inStates(agentTurns.status, turnMachine.from(event))))
    .returning({ id: agentTurns.id });
  if (!ended.length) return undefined;
  await trackTurnFinished(
    db,
    turn,
    {
      status,
      outcome: input.outcome,
      attentionReason: settle.uncertain.length && !keep ? "uncertain_input" : input.attentionReason,
      interruption: input.interruption,
    },
    now,
    input.usage ?? null,
  );
  await setItemStatus(db, settle.consumed, "consume");
  const passive = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.turnId, turn.id),
        eq(agentWorkItems.source, "thread_context"),
        inArray(agentWorkItems.status, claimableStatuses),
      ),
    );
  await setItemStatus(db, [...passive.map((item) => item.id), ...passiveQueued], "drop", {
    reason: "turn_finished",
  });
  await setItemStatus(db, settle.requeued, "requeue", { steered: false, turnId: null });
  await setItemStatus(db, settle.uncertain, "unconfirm", { reason: "no_consumption_evidence" });
  if (input.resume && turn.interruption !== "stop" && input.status !== "cancelled") {
    if (session)
      await admit(
        db,
        [
          {
            type: "host",
            source: "recovery",
            deviceId,
            session,
            turn: { id: turn.id, attempt: turn.attempt },
            body: input.resume,
          },
        ],
        now,
      );
  }
  await setSessionStatus(
    db,
    turn.sessionId,
    "rest",
    now,
    usageCharge(turn.startedAt, now, input.usage ?? turn.usage),
  );
  return { status, ...settle };
}
