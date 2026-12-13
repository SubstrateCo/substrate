import type { InboxSourceRef } from "@substrate/contracts/agent-work";
import type { Usage } from "@substrate/contracts/harness-runtime";

import type { DatabaseExecutor } from "../../../core/executor";
import { ConflictError, ValidationError } from "../../../errors";
import type { ItemRow } from "../queue/items";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRequests } from "../requests/requests.schema";
import { agentRoutines } from "../routines/routines.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurns } from "../turns/turns.schema";
import { failWork, runWorkflow, step } from "../workflow";
import { and, eq, lt, sql, type SQLWrapper } from "drizzle-orm";
import { Effect } from "effect";

export const goalLimits = {
  starts: 24,
  tools: 128,
  proposals: 4,
  reviewedProposals: 8,
  tokens: 1_000_000,
  elapsedMs: 3_600_000,
};

/** A conversation can contain several independent goals. Never lend a new
 * request's allowance to a timer or retry left behind by an older request. */
export function compatibleGoalItems(items: ItemRow[]) {
  const first = items.find((item) => item.lane === "owner") ?? items[0];
  if (!first) return [];
  return items.filter(
    (item) =>
      item.goalTurnId === first.goalTurnId &&
      item.collaborationRootTurnId === first.collaborationRootTurnId,
  );
}

function currentGoal(sessionId: SQLWrapper) {
  return sql`(select coalesce(active.goal_turn_id, active.id) from ${agentTurns} active
    where active.session_id=${sessionId} and active.status in ('assigned','running','waiting','stopping'))`;
}

export function exhausted(sessionId: SQLWrapper, itemGoal?: SQLWrapper) {
  // Timers accepted before rollout only carry their originating turn in source_ref.
  const goal = itemGoal
    ? sql`coalesce(${itemGoal}, case when ${agentWorkItems.source}='self_wake'
    then (select coalesce(parent.goal_turn_id, parent.id) from ${agentTurns} parent
      where parent.session_id=${sessionId} and parent.id=(${agentWorkItems.sourceRef}->>'setInTurnId')::uuid) end)`
    : currentGoal(sessionId);
  return sql<boolean>`exists (select 1 from ${agentTurns} budget where budget.id=${goal}
    and (budget.goal_starts>=${goalLimits.starts} or budget.goal_tool_calls>=${goalLimits.tools}
      or budget.goal_tokens>=${goalLimits.tokens} or budget.goal_elapsed_ms>=${goalLimits.elapsedMs}))`;
}

export const chargeStartEffect = Effect.fn("chargeStartEffect")(function* (
  db: DatabaseExecutor,
  sessionId: string,
  attempt: number,
  items: readonly { sourceRef: InboxSourceRef }[],
  session: typeof agentSessions.$inferSelect | null,
  turnId: string,
) {
  const decisions =
    attempt === 1
      ? items.flatMap(({ sourceRef }) =>
          sourceRef.source === "owner_message" && sourceRef.overhead ? [sourceRef.overhead] : [],
        )
      : [];
  const tokens = decisions.reduce((sum, item) => sum + item.tokens, 0);
  const elapsed = decisions.reduce((sum, item) => sum + item.elapsedMs, 0);
  const [charged] = yield* step(() =>
    db
      .update(agentTurns)
      .set({
        goalStarts: sql`${agentTurns.goalStarts}+1`,
        goalTokens: sql`${agentTurns.goalTokens}+${tokens}`,
        goalElapsedMs: sql`${agentTurns.goalElapsedMs}+${elapsed}`,
      })
      .where(
        and(
          eq(
            agentTurns.id,
            sql`(select coalesce(child.goal_turn_id, child.id) from ${agentTurns} child
        where child.id=${turnId} and child.session_id=${sessionId})`,
          ),
          lt(agentTurns.goalStarts, goalLimits.starts),
          lt(agentTurns.goalTokens, goalLimits.tokens - tokens),
          lt(agentTurns.goalElapsedMs, goalLimits.elapsedMs - elapsed),
          lt(agentTurns.goalToolCalls, goalLimits.tools),
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!charged)
    return yield* failWork(new ConflictError("This goal has reached its automatic work limit."));
  if (attempt !== 1 || !session) return;
  if (
    session.kind === "task" &&
    items.some(({ sourceRef }) => sourceRef.source === "record_event")
  ) {
    // An update can arrive while a prerequisite is still blocking the first assignment.
    yield* step(() =>
      db
        .update(agentWorkItems)
        .set({ goalTurnId: turnId })
        .where(
          and(
            eq(agentWorkItems.sessionId, sessionId),
            eq(agentWorkItems.source, "subscription_event"),
            eq(agentWorkItems.status, "pending"),
            sql`${agentWorkItems.goalTurnId} is null`,
          ),
        ),
    );
  }
  const source = items.find(
    ({ sourceRef }) => sourceRef.source === "subscription_event" || sourceRef.source === "routine",
  )?.sourceRef;
  if (source?.source !== "routine" && source?.source !== "subscription_event") return;
  const revision =
    source.source === "routine"
      ? source.revision
      : (source.revision ??
        sql<number>`(select revision from ${agentSubscriptions} where id=${source.subscriptionId})`);
  yield* step(() =>
    db
      .update(agentSessions)
      .set({ sourceRevision: revision })
      .where(eq(agentSessions.id, sessionId)),
  );
});

export const chargeUsageEffect = Effect.fn("chargeUsageEffect")(function* (
  db: DatabaseExecutor,
  turn: Pick<typeof agentTurns.$inferSelect, "id" | "goalTurnId" | "startedAt" | "status"> &
    Partial<Pick<typeof agentTurns.$inferSelect, "collaborationRootTurnId">>,
  now: Date,
  usage: Usage | null,
) {
  if (!turn.startedAt || turn.status === "assigned") return;
  const tokens = usage?.totalTokens ?? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
  const elapsed = Math.max(0, now.getTime() - turn.startedAt.getTime());
  yield* step(() =>
    db
      .update(agentTurns)
      .set({
        goalTokens: sql`least(${goalLimits.tokens},${agentTurns.goalTokens}::bigint+${Math.max(0, Math.ceil(tokens))})`,
        goalElapsedMs: sql`least(${goalLimits.elapsedMs},${agentTurns.goalElapsedMs}::bigint+${elapsed})`,
      })
      .where(
        sql`(${agentTurns.id}=${turn.goalTurnId ?? turn.id} or
          (${agentTurns.id}=${turn.collaborationRootTurnId ?? turn.goalTurnId ?? turn.id}
            and ${agentTurns.collaborationState}='active'))`,
      ),
  );
});

async function chargeCollaborationTool(db: DatabaseExecutor, rootId: string) {
  const [charged] = await db
    .update(agentTurns)
    .set({
      goalToolCalls: sql`case when ${agentTurns.collaborationState}='active'
      then ${agentTurns.goalToolCalls}+1 else ${agentTurns.goalToolCalls} end`,
    })
    .where(
      and(
        eq(agentTurns.id, rootId),
        sql`(${agentTurns.collaborationState} is null or (${agentTurns.collaborationState}='active'
          and ${agentTurns.goalToolCalls}<${goalLimits.tools}
          and ${agentTurns.goalTokens}<${goalLimits.tokens}
          and ${agentTurns.goalElapsedMs}<${goalLimits.elapsedMs}))`,
      ),
    )
    .returning({ id: agentTurns.id });
  if (!charged) throw new ConflictError("This collaboration has reached its resource allowance.");
}

export const chargeToolEffect = Effect.fn("chargeToolEffect")(function* (
  db: DatabaseExecutor,
  sessionId: string,
  proposal: boolean,
  report: boolean,
  collaborationRootId?: string,
) {
  const [spent] = yield* step(() =>
    db
      .update(agentTurns)
      .set({
        goalToolCalls: sql`${agentTurns.goalToolCalls}+1`,
        goalProposals: proposal ? sql`${agentTurns.goalProposals}+1` : undefined,
      })
      .where(
        and(
          eq(
            agentTurns.id,
            sql`(select coalesce(child.goal_turn_id,child.id) from ${agentTurns} child
      where child.session_id=${sessionId} and child.status in ('running','waiting')
      and child.lease_expires_at > now()
      and child.started_at > now() - ${goalLimits.elapsedMs} * interval '1 millisecond')`,
          ),
          lt(agentTurns.goalToolCalls, goalLimits.tools),
          lt(agentTurns.goalTokens, goalLimits.tokens),
          lt(agentTurns.goalElapsedMs, goalLimits.elapsedMs),
          proposal
            ? sql`(${agentTurns.goalProposals} < ${goalLimits.proposals} or (
            ${agentTurns.goalProposals} < ${goalLimits.reviewedProposals}
            and ${agentTurns.kind}='interactive'
            and exists (select 1 from ${agentSessions} s join ${agentTurns} active on active.session_id=s.id
              where s.id=${sessionId} and s.kind='dm' and s.id=${agentTurns.sessionId}
              and active.kind='interactive' and active.status in ('running','waiting'))
            and ${agentTurns.goalProposals} < ${goalLimits.proposals} + (
              select count(*) from ${agentRequests} r join ${agentTurns} t on t.id=r.turn_id
              where t.session_id=${sessionId} and coalesce(t.goal_turn_id,t.id)=${agentTurns.id}
              and r.kind='proposal' and r.outcome->>'status'='executed'
            )
          ))`
            : undefined,
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!spent)
    return yield* failWork(new ValidationError("This goal has reached its automatic work limit."));
  if (collaborationRootId) yield* step(() => chargeCollaborationTool(db, collaborationRootId));
  if (!report) return;
  const [reserved] = yield* step(() =>
    db
      .update(agentTurns)
      .set({ reportSent: true })
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.id, sessionId),
          eq(agentTurns.sessionId, agentSessions.id),
          eq(agentTurns.reportSent, false),
          sql`${agentTurns.id} = (
          with recursive lineage(id) as (
            select active.id from ${agentTurns} active where active.session_id=${sessionId}
              and active.status in ('running','waiting')
            union
            select coalesce(i.source_ref->>'setInTurnId', i.source_ref->>'turnId', i.goal_turn_id::text)::uuid
            from lineage l join ${agentWorkItems} i on i.turn_id=l.id
            where i.session_id=${sessionId} and i.source in ('self_wake','recovery','answer','approval_result')
              and i.status in ('submitted','consumed')
          )
          select (array_agg(run.id))[1] from lineage l join ${agentTurns} run on run.id=l.id
          where run.session_id=${sessionId} and run.report_sent is not null
          having count(*) = 1
        )`,
          sql`exists (
      select 1 from (
        select 'routine:' || id as key,user_agent_id,revision,destination_conversation_id,destination_thread_id
        from ${agentRoutines} where enabled and revision=approved_revision and allow_report and (expires_at is null or expires_at>now())
          and (last_fired_at is null or last_fired_at <= ${agentTurns.createdAt})
          and (next_fire_at is null or next_fire_at > now())
        union all
        select 'subscription:' || id,user_agent_id,revision,destination_conversation_id,destination_thread_id
        from ${agentSubscriptions} where status='active' and standing and allow_report and (expires_at is null or expires_at>now())
      ) source where source.key=agent_sessions.key and source.user_agent_id=agent_sessions.user_agent_id
      and source.revision=agent_sessions.source_revision and source.destination_conversation_id=agent_sessions.destination_conversation_id
      and source.destination_thread_id is not distinct from agent_sessions.destination_thread_id
    )`,
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!reserved)
    return yield* failWork(
      new ValidationError("No unused report permission for this destination and revision."),
    );
});

export function chargeTool(...args: Parameters<typeof chargeToolEffect>) {
  return runWorkflow(chargeToolEffect(...args));
}
