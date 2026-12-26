import {
  turnMachine,
  type TurnAttentionReason,
  type TurnInterruption,
  type TurnOutcome,
} from "@substrate/contracts/agent-work";
import type { HostFinishInput, HostFinishResult } from "@substrate/contracts/agent-work/control";
import type { QuotaFailure, Usage } from "@substrate/contracts/harness-runtime";

import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messagingMessages } from "../../../messaging/schema";
import { admitEffect } from "../../admission/admission";
import { chargeUsageEffect } from "../../admission/goal-budget";
import { currentTaskScope } from "../../admission/task-scope";
import { trackTurnFinished } from "../../analytics";
import { inStates } from "../../machine-sql";
import { claimableStatuses, setItemStatusEffect } from "../../queue/items";
import { setSessionStatus, type SessionRow } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { wakeHistoryEffect } from "../../queue/wakes";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentRequests } from "../../requests/requests.schema";
import { retireReportedWatch } from "../../subscriptions/subscriptions";
import { dropContinuationsEffect } from "../../turns/stop";
import { agentTurns } from "../../turns/turns.schema";
import { step, runWorkflow, type WorkFailure } from "../../workflow";
import { liveStatuses, type TurnRow } from "../held-turn";
import { and, desc, eq, inArray, ne, isNotNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";

export interface FinishTurnInput {
  status: HostFinishInput["status"];
  outcome?: TurnOutcome | null;
  error?: string | null;
  quotaFailure?: QuotaFailure | null;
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

/** A private assignment report finishes the turn, not the task. Scheduled checks
 * and open requests represent waits and must remain able to resume the session. */
const unfinishedWork = Effect.fnUntraced(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  task: boolean,
  now: Date,
) {
  if (!task && (yield* wakeHistoryEffect(db, turn.id, turn.sessionId)).length < 2) return;
  const receipt = task
    ? sql`exists (
      select 1 from ${agentSessions} s
      join ${messagingMessages} m on m.conversation_id=s.destination_conversation_id
      where s.id=${turn.sessionId} and m.origin_turn_id=${turn.id}
        and m.author_actor_entity_id=${turn.agentActorEntityId} and m.deleted_at is null
        and exists (select 1 from ${agentWorkItems} i where i.turn_id=${turn.id}
          and i.session_id=s.id and i.source='record_event' and not i.held
          and i.status in ('submitted','consumed'))
    )`
    : sql`exists (
    select 1 from ${messagingMessages} m where m.origin_turn_id=${turn.id}
      and m.author_actor_entity_id=${turn.agentActorEntityId} and m.deleted_at is null
  ) or exists (
    select 1 from ${entities} e where e.origin_turn_id=${turn.id}
      and e.organization_id=${turn.organizationId} and e.deleted_at is null
  )`;
  const [wait] = yield* step(() =>
    db
      .select({
        pending: sql<boolean>`${receipt} or exists (
        select 1 from ${agentWorkItems} i where i.session_id=${turn.sessionId}
          and i.goal_turn_id=${turn.goalTurnId ?? turn.id}
          and i.status in ('pending','confirmed_unconsumed') and i.source<>'thread_context'
      ) or exists (
        select 1 from ${agentRequests} r where r.turn_id=${turn.id} and r.status='pending'
          and (r.expires_at is null or r.expires_at>${now.toISOString()}::timestamptz)
      )`,
      })
      .from(agentTurns)
      .where(
        and(eq(agentTurns.id, turn.id), task ? currentTaskScope(agentTurns.sessionId) : undefined),
      ),
  );
  if (!wait || wait.pending) return;
  return task
    ? "The task is still open. Check the task and retry to continue."
    : "The last follow-up check ran without a result. Check the source and retry to continue.";
});

export const finishTurnEffect = Effect.fn("AgentWork.finishTurn")(function* (
  db: DatabaseExecutor,
  turn: TurnRow,
  input: FinishTurnInput,
  deviceId: string | null,
  now: Date,
  /** The turn's session, when the caller read it with the turn. */
  known?: { session: SessionRow | null },
): Effect.fn.Return<HostFinishResult | undefined, WorkFailure> {
  if (!liveStatuses.includes(turn.status)) return undefined;
  const session =
    known?.session ??
    (yield* step(() =>
      db.select().from(agentSessions).where(eq(agentSessions.id, turn.sessionId)),
    ))[0];
  const memory = session?.kind === "memory";
  if (memory) {
    input = { ...input, resume: undefined };
    yield* step(() =>
      db
        .update(agentTurns)
        .set({ status: turnMachine.events.settleFailed.to })
        .where(
          and(
            eq(agentTurns.sessionId, turn.sessionId),
            ne(agentTurns.id, turn.id),
            inStates(agentTurns.status, turnMachine.from("settleFailed")),
          ),
        ),
    );
    if (input.status === "failed" && input.attentionReason === "memory_capacity") {
      input = { ...input, status: "needs_attention" };
    } else if (input.status === "failed" || input.status === "needs_attention") {
      const previous = yield* step(() =>
        db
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
          .limit(2),
      );
      const attention = previous.length === 2 && previous.every((row) => row.status === "failed");
      input = {
        ...input,
        status: attention ? "needs_attention" : "failed",
        attentionReason: attention ? "failed" : null,
      };
    }
  }
  const items = yield* step(() =>
    db
      .select()
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.turnId, turn.id),
          or(
            eq(agentWorkItems.status, "submitted"),
            and(
              eq(agentWorkItems.status, "consumed"),
              inArray(agentWorkItems.source, ["self_wake", "recovery"]),
            ),
          ),
        ),
      ),
  );
  if (turn.interruption === "stop" || input.interruption === "stop")
    input = { ...input, interruption: "stop", status: "cancelled", resume: undefined };
  const task = session?.kind === "task";
  if (
    input.status === "completed" &&
    !turn.handoff &&
    (task || items.some((item) => item.source === "self_wake" || item.source === "recovery"))
  ) {
    const error = yield* unfinishedWork(db, turn, task, now);
    if (error)
      input = {
        ...input,
        status: "needs_attention",
        attentionReason: task ? "failed" : "interrupted_again",
        error,
        resume: undefined,
      };
  }
  const consumed = new Set(input.consumedItemIds ?? []);
  const queued = new Set(input.stillQueuedItemIds ?? []);
  // Keep the submitted reflect item: it blocks new reviews and supplies the original cursor on retry.
  const keep = input.status === "needs_attention";
  const settle: Omit<HostFinishResult, "status"> = {
    consumed: [],
    requeued: [],
    uncertain: [],
  };
  const passiveQueued: string[] = [];
  for (const item of items) {
    if (item.status !== "submitted") continue;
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
  const ended = yield* step(() =>
    db
      .update(agentTurns)
      .set({
        status,
        outcome: input.outcome ?? null,
        error: input.error ?? null,
        quotaFailure: input.quotaFailure ?? null,
        attentionReason:
          settle.uncertain.length && !keep ? "uncertain_input" : (input.attentionReason ?? null),
        interruption: input.interruption ?? turn.interruption,
        usage: input.usage ?? turn.usage,
        finishedAt: now,
        // Retain the execution device for owner history; terminal status ends its authority.
        leaseExpiresAt: turn.leaseDeviceId ? now : null,
      })
      .where(
        and(
          eq(agentTurns.id, turn.id),
          eq(agentTurns.attempt, turn.attempt),
          turn.interruption !== "stop"
            ? sql`${agentTurns.interruption} is distinct from 'stop'`
            : undefined,
          inStates(agentTurns.status, turnMachine.from(event)),
        ),
      )
      .returning({ interruption: agentTurns.interruption }),
  );
  if (!ended.length) {
    if (turn.interruption === "stop") return undefined;
    // Stop may have won after the host validated its lease. Settle the same
    // attempt's receipts under the server's interruption, never its resume note.
    const [stopped] = yield* step(() =>
      db
        .select()
        .from(agentTurns)
        .where(
          and(
            eq(agentTurns.id, turn.id),
            eq(agentTurns.attempt, turn.attempt),
            eq(agentTurns.status, "stopping"),
            eq(agentTurns.interruption, "stop"),
          ),
        ),
    );
    if (!stopped) return undefined;
    return yield* finishTurnEffect(db, stopped, input, deviceId, now, { session: session ?? null });
  }
  const cancelled = ended[0]!.interruption === "stop" || input.status === "cancelled";
  if (cancelled) yield* dropContinuationsEffect(db, [turn]);
  yield* step(() =>
    trackTurnFinished(
      db,
      turn,
      {
        status,
        outcome: input.outcome,
        attentionReason:
          settle.uncertain.length && !keep ? "uncertain_input" : input.attentionReason,
        interruption: ended[0]!.interruption,
      },
      now,
      input.usage ?? null,
    ),
  );
  yield* setItemStatusEffect(db, settle.consumed, "consume");
  const delivered = event === "complete" && !input.resume && !turn.handoff;
  if (delivered && session?.kind === "subscription") {
    for (const { id, sourceRef } of items) {
      if (sourceRef.source !== "subscription_event" || !settle.consumed.includes(id)) continue;
      yield* step(() => retireReportedWatch(db, turn, sourceRef));
    }
  }
  const passive = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.turnId, turn.id),
          eq(agentWorkItems.source, "thread_context"),
          inArray(agentWorkItems.status, claimableStatuses),
        ),
      ),
  );
  yield* setItemStatusEffect(db, [...passive.map((item) => item.id), ...passiveQueued], "drop", {
    reason: "turn_finished",
  });
  yield* setItemStatusEffect(db, settle.requeued, "requeue", { steered: false, turnId: null });
  yield* setItemStatusEffect(db, settle.uncertain, "unconfirm", {
    reason: "no_consumption_evidence",
  });
  const { resume } = input;
  if (resume && !cancelled) {
    if (session)
      yield* admitEffect(
        db,
        [
          {
            type: "host",
            source: "recovery",
            deviceId,
            session,
            turn: { id: turn.id, attempt: turn.attempt },
            body: resume,
          },
        ],
        now,
      );
  }
  yield* chargeUsageEffect(db, turn, now, input.usage ?? turn.usage);
  yield* step(() => setSessionStatus(db, turn.sessionId, "rest", now));
  return { status, ...settle };
});

export function finishTurn(...args: Parameters<typeof finishTurnEffect>) {
  return runWorkflow(finishTurnEffect(...args));
}
