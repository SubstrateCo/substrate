import { inboxItemMachine, type InboxSourceRef } from "@substrate/contracts/agent-work";
import type { Usage } from "@substrate/contracts/harness-runtime";

import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import { inStates } from "../machine-sql";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRoutines } from "../routines/routines.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { and, eq, lt, inArray, sql, type SQLWrapper } from "drizzle-orm";

// Server ceilings for one accepted goal. Child inputs spend the remaining allowance.
export const goalLimits = {
  starts: 24,
  tools: 128,
  proposals: 4,
  tokens: 1_000_000,
  elapsedMs: 3_600_000,
};

export function exhausted(sessionId: SQLWrapper) {
  return sql<boolean>`exists (select 1 from ${agentSessions} budget where budget.id=${sessionId}
    and (budget.goal_starts>=${goalLimits.starts} or budget.goal_tool_calls>=${goalLimits.tools}
      or budget.goal_tokens>=${goalLimits.tokens} or budget.goal_elapsed_ms>=${goalLimits.elapsedMs}))`;
}

function freshBudget() {
  return {
    goalStarts: 0,
    goalTokens: 0,
    goalElapsedMs: 0,
    goalToolCalls: 0,
    goalProposals: 0,
    reportSent: false,
  };
}

/** Called only after winning the transition to running. A retry is never a new assignment. */
export async function chargeStart(
  db: DatabaseExecutor,
  sessionId: string,
  attempt: number,
  items: readonly { sourceRef: InboxSourceRef }[],
  session: typeof agentSessions.$inferSelect | null,
) {
  const fresh =
    attempt === 1 &&
    items.some(({ sourceRef }) =>
      ["owner_message", "record_event", "routine", "reflect", "subscription_review"].includes(
        sourceRef.source,
      ),
    );
  const source = items.find(
    ({ sourceRef }) => sourceRef.source === "subscription_event" || sourceRef.source === "routine",
  )?.sourceRef;
  // A later request in the same rolling conversation must not revive spent work.
  if (fresh && session && budgetSpent(session)) {
    await db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events.drop.to, reason: "goal_budget_spent" })
      .where(
        and(
          eq(agentWorkItems.sessionId, sessionId),
          eq(agentWorkItems.status, "pending"),
          inStates(agentWorkItems.status, inboxItemMachine.from("drop")),
          inArray(agentWorkItems.source, ["self_wake", "epoch", "recovery"]),
        ),
      );
  }
  let revision;
  if (source?.source === "routine") revision = source.revision;
  if (source?.source === "subscription_event")
    revision = sql<number>`(select revision from ${agentSubscriptions} where id=${source.subscriptionId})`;
  await db
    .update(agentSessions)
    .set({
      ...(fresh ? freshBudget() : undefined),
      goalStarts: fresh ? 1 : sql`${agentSessions.goalStarts}+1`,
      sourceRevision: attempt === 1 ? revision : undefined,
      reportSent: fresh || (attempt === 1 && source) ? false : undefined,
    })
    .where(eq(agentSessions.id, sessionId));
}

function budgetSpent(session: typeof agentSessions.$inferSelect) {
  const modelSpent =
    session.goalStarts >= goalLimits.starts || session.goalTokens >= goalLimits.tokens;
  return (
    modelSpent ||
    session.goalToolCalls >= goalLimits.tools ||
    session.goalElapsedMs >= goalLimits.elapsedMs
  );
}

export function usageCharge(started: Date | null, now: Date, usage: Usage | null) {
  const tokens = usage?.totalTokens ?? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
  const elapsed = started ? Math.max(0, now.getTime() - started.getTime()) : 0;
  return {
    goalTokens: sql`least(${goalLimits.tokens},${agentSessions.goalTokens}::bigint+${Math.max(0, Math.ceil(tokens))})`,
    goalElapsedMs: sql`least(${goalLimits.elapsedMs},${agentSessions.goalElapsedMs}::bigint+${elapsed})`,
  };
}

/** A report is a single text reply to the approved destination. Recheck the
 * revision and reserve it in the same transaction that publishes the message. */
export async function chargeTool(
  db: DatabaseExecutor,
  sessionId: string,
  proposal: boolean,
  report: boolean,
) {
  const [spent] = await db
    .update(agentSessions)
    .set({
      goalToolCalls: sql`${agentSessions.goalToolCalls}+1`,
      goalProposals: proposal ? sql`${agentSessions.goalProposals}+1` : undefined,
      reportSent: report ? true : undefined,
    })
    .where(
      and(
        eq(agentSessions.id, sessionId),
        lt(agentSessions.goalToolCalls, goalLimits.tools),
        proposal ? lt(agentSessions.goalProposals, goalLimits.proposals) : undefined,
        report ? eq(agentSessions.reportSent, false) : undefined,
        report
          ? sql`exists (
      select 1 from (
        select 'routine:' || id as key,user_agent_id,revision,destination_conversation_id,destination_thread_id
        from ${agentRoutines} where enabled and revision=approved_revision and allow_report and (expires_at is null or expires_at>now())
        union all
        select 'subscription:' || id,user_agent_id,revision,destination_conversation_id,destination_thread_id
        from ${agentSubscriptions} where status='active' and standing and allow_report and (expires_at is null or expires_at>now())
      ) source where source.key=agent_sessions.key and source.user_agent_id=agent_sessions.user_agent_id
      and source.revision=agent_sessions.source_revision and source.destination_conversation_id=agent_sessions.destination_conversation_id
      and source.destination_thread_id is not distinct from agent_sessions.destination_thread_id
    )`
          : undefined,
      ),
    )
    .returning({ id: agentSessions.id });
  if (!spent)
    throw new ValidationError(
      report
        ? "No unused report permission for this destination and revision."
        : "This goal has reached its automatic work limit.",
    );
}
