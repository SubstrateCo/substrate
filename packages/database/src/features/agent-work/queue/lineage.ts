import { sessionKeys } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { agentTurns } from "../turns/turns.schema";
import { step, type WorkFailure } from "../workflow";
import type { NewWorkItem } from "./items";
import { agentSessions } from "./sessions.schema";
import { agentWorkItems } from "./work-items.schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

const inheritedGoalEffect = Effect.fn("inheritedGoal")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
) {
  const { session, followThreadId, sourceRef: ref } = item;
  if (ref.source === "agent_message" || (ref.source === "record_event" && item.parentTurnId))
    return null;
  const taskUpdate = session.kind === "task" && ref.source === "subscription_event";
  // The peer is evidence, not a new budget for an existing assignment.
  const parentTurnId = taskUpdate ? undefined : item.parentTurnId;
  const follow = taskUpdate || followThreadId;
  if (!parentTurnId && !follow && ref.source !== "epoch") return null;
  const origin = followThreadId
    ? sql`(select id from ${agentSessions}
    where user_agent_id=${session.userAgentId} and organization_id=${session.organizationId}
    and key=${sessionKeys.thread(followThreadId)})`
    : session.id;
  const [parent] = yield* step(() =>
    db
      .select({ id: agentTurns.id, goal: agentTurns.goalTurnId })
      .from(agentTurns)
      .where(
        and(
          eq(agentTurns.organizationId, session.organizationId),
          parentTurnId ? eq(agentTurns.id, parentTurnId) : eq(agentTurns.sessionId, origin),
          parentTurnId && ref.source !== "subscription_event"
            ? eq(agentTurns.sessionId, session.id)
            : undefined,
          follow && !parentTurnId
            ? sql`exists (select 1 from ${agentWorkItems} assignment
        where assignment.turn_id=${agentTurns.id} and assignment.source=${taskUpdate ? "record_event" : "owner_message"}
        and assignment.status not in ('dropped','expired','superseded'))`
            : undefined,
        ),
      )
      .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
      .limit(1),
  );
  if (!parent) return parentTurnId ? undefined : null;
  return parent.goal ?? parent.id;
});

const activeSessionCollaborationRootEffect = Effect.fn("activeSessionCollaborationRoot")(function* (
  db: DatabaseExecutor,
  sessionId: string,
) {
  const [current] = yield* step(() =>
    db
      .select({ root: agentTurns.collaborationRootTurnId })
      .from(agentTurns)
      .where(
        and(
          eq(agentTurns.sessionId, sessionId),
          sql`exists (select 1 from ${agentTurns} chain
            where chain.id=${agentTurns.collaborationRootTurnId}
              and chain.collaboration_state is distinct from 'stopped'
              and (${agentTurns.status} in ('assigned','running','waiting','stopping') or
                (chain.collaboration_state='active' and exists (
                  select 1 from ${agentWorkItems} pending
                  where pending.collaboration_root_turn_id=chain.id
                    and pending.status in ('pending','submitted','confirmed_unconsumed','uncertain')
                ))))`,
        ),
      )
      .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
      .limit(1),
  );
  return current?.root ?? null;
});

/**
 * Resolves the inherited goal turn and collaboration root for a newly enqueued item.
 * Returns `undefined` if an explicit parent turn no longer exists.
 */
export const resolveItemLineageEffect = Effect.fn("resolveItemLineage")(function* (
  db: DatabaseExecutor,
  item: NewWorkItem,
): Effect.fn.Return<
  { goalTurnId: string | null; collaborationRootTurnId: string | null } | undefined,
  WorkFailure
> {
  const goalTurnId = yield* inheritedGoalEffect(db, item);
  if (goalTurnId === undefined) return;
  const parentId = item.parentTurnId ?? goalTurnId;
  const [parent] = parentId
    ? yield* step(() =>
        db
          .select({ root: agentTurns.collaborationRootTurnId })
          .from(agentTurns)
          .where(
            and(
              eq(agentTurns.id, parentId),
              eq(agentTurns.organizationId, item.session.organizationId),
              eq(agentTurns.ownerUserId, item.session.ownerUserId),
            ),
          ),
      )
    : [];
  let collaborationRootTurnId = parent?.root ?? null;
  if (!collaborationRootTurnId && item.sourceRef.source === "owner_message") {
    collaborationRootTurnId = yield* activeSessionCollaborationRootEffect(db, item.session.id);
  }
  return { goalTurnId, collaborationRootTurnId };
});
