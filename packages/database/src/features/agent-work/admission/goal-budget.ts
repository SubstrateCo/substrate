import type { InboxSourceRef } from "@substrate/contracts/agent-work";
import type { ExecutionLimits } from "@substrate/contracts/agents";
import type { Usage } from "@substrate/contracts/harness-runtime";

import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { ConflictError, ValidationError } from "../../../errors";
import type { ItemRow } from "../queue/items";
import { agentSessions } from "../queue/sessions.schema";
import { sourceRefSql } from "../queue/source-ref-sql";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRequests } from "../requests/requests.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurns } from "../turns/turns.schema";
import { failWork, runWorkflow, step } from "../workflow";
import { and, eq, sql, type SQLWrapper } from "drizzle-orm";
import { Effect } from "effect";

// Read the root agent's current settings in the same statement as each guarded charge.
function limit(key: keyof ExecutionLimits) {
  return sql`coalesce((policy.execution_limits ->> ${key}::text)::numeric, 'Infinity'::numeric)`;
}
const timeLimit = sql`(${limit("minutes")} * 60000)`;
function permitted(condition: SQLWrapper) {
  return sql`exists (select 1 from ${userAgents} policy
    where policy.id=${agentTurns.userAgentId} and ${condition})`;
}
export function timeAvailable(elapsed: number) {
  return permitted(sql`${agentTurns.goalElapsedMs}::bigint + ${elapsed} < ${timeLimit}`);
}
export function addGoalTime(elapsed: number) {
  return sql`least(2147483647,${agentTurns.goalElapsedMs}::bigint+${elapsed})`;
}

// Usage is telemetry, not an admission limit. Saturate the PostgreSQL integer counter.
export function addGoalTokens(tokens: number) {
  return sql`least(2147483647,${agentTurns.goalTokens}::bigint+${Math.max(0, Math.ceil(tokens))}::numeric)`;
}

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
      where parent.session_id=${sessionId} and parent.id=${sourceRefSql.setInTurnIdUuid}) end)`
    : currentGoal(sessionId);
  return sql<boolean>`exists (select 1 from ${agentTurns} budget
    join ${userAgents} policy on policy.id=budget.user_agent_id where budget.id=${goal}
    and (budget.goal_starts>=${limit("starts")} or budget.goal_tool_calls>=${limit("tools")}
      or budget.goal_elapsed_ms>=${timeLimit}))`;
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
          (sourceRef.source === "owner_message" || sourceRef.source === "agent_message") &&
          sourceRef.overhead
            ? [sourceRef.overhead]
            : [],
        )
      : [];
  const tokens = decisions.reduce((sum, item) => sum + item.tokens, 0);
  const elapsed = decisions.reduce((sum, item) => sum + item.elapsedMs, 0);
  const [charged] = yield* step(() =>
    db
      .update(agentTurns)
      .set({
        goalStarts: sql`${agentTurns.goalStarts}+1`,
        goalTokens: addGoalTokens(tokens),
        goalElapsedMs: addGoalTime(elapsed),
      })
      .where(
        and(
          eq(
            agentTurns.id,
            sql`(select coalesce(child.goal_turn_id, child.id) from ${agentTurns} child
        where child.id=${turnId} and child.session_id=${sessionId})`,
          ),
          permitted(sql`${agentTurns.goalStarts}<${limit("starts")}
            and ${agentTurns.goalElapsedMs}::bigint + ${elapsed}<${timeLimit}
            and ${agentTurns.goalToolCalls}<${limit("tools")}`),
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
        goalTokens: addGoalTokens(tokens),
        goalElapsedMs: addGoalTime(elapsed),
      })
      .where(
        sql`(${agentTurns.id}=${turn.goalTurnId ?? turn.id} or
          (${agentTurns.id}=${turn.collaborationRootTurnId ?? turn.goalTurnId ?? turn.id}
            and ${agentTurns.collaborationState}='active'))`,
      ),
  );
});

export const goalLimitReachedMessage =
  "This goal has reached its automatic work limit. Stop work. For an interactive tool limit, send one plain reply here with saved changes and unfinished work. Omit mentions, ask, attachments and destination.";
export const collaborationLimitReachedMessage =
  "This collaboration has reached its resource allowance.";

const turnElapsedMs = sql`greatest(0,extract(epoch from (now()-${agentTurns.startedAt}))*1000)`;

/** Non-locking read check matching `toolAvailable` for a resolved turn row in `agent_turns`. */
export function turnToolBudgetAvailable() {
  return sql<boolean>`exists (select 1 from ${agentTurns} budget
    join ${userAgents} policy on policy.id=budget.user_agent_id
    where budget.id=coalesce(${agentTurns.goalTurnId},${agentTurns.id})
      and budget.goal_tool_calls<${limit("tools")}
      and budget.goal_elapsed_ms+${turnElapsedMs}<${timeLimit})`;
}

/** Non-locking read check matching `chargeCollaborationTool` for a resolved turn row in `agent_turns`. */
export function turnCollaborationBudgetAvailable() {
  return sql<boolean>`(${agentTurns.collaborationRootTurnId} is null
    or ${agentTurns.collaborationRootTurnId}=coalesce(${agentTurns.goalTurnId},${agentTurns.id})
    or exists (select 1 from ${agentTurns} collab
      where collab.id=${agentTurns.collaborationRootTurnId}
        and (collab.collaboration_state is null
          or (collab.collaboration_state='active'
            and exists (select 1 from ${userAgents} policy
              where policy.id=collab.user_agent_id
                and collab.goal_tool_calls<${limit("tools")}
                and collab.goal_elapsed_ms+${turnElapsedMs}<${timeLimit})))))`;
}

function toolAvailable(sessionId: string, finalReply = false) {
  // Reserve the extra call on the goal row itself. Concurrent reports compete
  // for the same slot and a failed publish rolls the charge back.
  const ceiling = finalReply ? sql`least(${limit("tools")} + 1, 2147483647)` : limit("tools");
  return permitted(sql`${agentTurns.goalToolCalls}<${ceiling}
    and ${agentTurns.goalElapsedMs} + (select greatest(0,extract(epoch from (now()-child.started_at))*1000)
      from ${agentTurns} child where child.session_id=${sessionId}
      and child.status in ('running','waiting')) < ${timeLimit}`);
}

async function chargeCollaborationTool(db: DatabaseExecutor, rootId: string, sessionId: string) {
  const [charged] = await db
    .update(agentTurns)
    .set({
      goalToolCalls: sql`case when ${agentTurns.collaborationState}='active'
      then ${agentTurns.goalToolCalls}+1 else ${agentTurns.goalToolCalls} end`,
    })
    .where(
      and(
        eq(agentTurns.id, rootId),
        sql`(${agentTurns.collaborationState} is null or
          (${agentTurns.collaborationState}='active' and ${toolAvailable(sessionId)}))`,
      ),
    )
    .returning({ id: agentTurns.id });
  if (!charged) throw new ConflictError(collaborationLimitReachedMessage);
}

export const chargeToolEffect = Effect.fn("chargeToolEffect")(function* (
  db: DatabaseExecutor,
  sessionId: string,
  proposal: boolean,
  collaborationRootId?: string,
  finalReply = false,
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
            sql`(select coalesce(child.goal_turn_id,child.id)
            from ${agentTurns} child where child.session_id=${sessionId}
            and child.status in ('running','waiting') and child.lease_expires_at > now())`,
          ),
          toolAvailable(sessionId, finalReply && !proposal && !collaborationRootId),
          proposal
            ? permitted(sql`(${agentTurns.goalProposals} < ${limit("proposals")} or (
            ${agentTurns.goalProposals} < ${limit("reviewedProposals")}
            and ${agentTurns.goalProposals} < ${limit("proposals")} + (
              select count(*) from ${agentRequests} r join ${agentTurns} t on t.id=r.turn_id
               where coalesce(t.goal_turn_id,t.id)=${agentTurns.id}
              and r.kind='proposal' and r.outcome->>'status'='executed'
            )
          ))`)
            : undefined,
        ),
      )
      .returning({ id: agentTurns.id }),
  );
  if (!spent) return yield* failWork(new ValidationError(goalLimitReachedMessage));
  if (collaborationRootId)
    yield* step(() => chargeCollaborationTool(db, collaborationRootId, sessionId));
});

export function chargeTool(...args: Parameters<typeof chargeToolEffect>) {
  return runWorkflow(chargeToolEffect(...args));
}
