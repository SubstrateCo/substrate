import {
  requestMachine,
  wakeReason,
  type AgentRequestView,
  type InboxSourceRef,
} from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { entityReaders } from "../../../core/permissions/visibility";
import type { SessionIdentity } from "../../../core/session/identity";
import { visibleConversations } from "../../messaging/access";
import { conversationName } from "../../messaging/channel-record";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { inStates } from "../machine-sql";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentTurns } from "../turns/turns.schema";
import { deletedTargets, toRequestView } from "../views";
import { runWorkflow, step, type WorkFailure } from "../workflow";
import { agentRequests } from "./requests.schema";
import { and, desc, eq, gt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";

export function ownedRequests(identity: SessionIdentity) {
  return and(
    eq(agentRequests.ownerUserId, identity.userId),
    eq(agentRequests.organizationId, identity.organizationId),
  );
}

/**
 * The owner's request views. The statement checks conversation visibility once, in a CTE that the
 * join, the target check and `visibleConversationId` share. The CTE checks only the conversations
 * that the selected requests name. With `visibleConversationId`, there are no rows unless the owner
 * can see that conversation.
 */
const requestViewsEffect = Effect.fn("requestViewsEffect")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  where: SQL | undefined,
  { visibleConversationId }: { visibleConversationId?: string } = {},
): Effect.fn.Return<AgentRequestView[], WorkFailure> {
  const selected = and(ownedRequests(identity), where);
  const targets = sql`jsonb_object_keys(${agentRequests.targetBasis}->'conversations')`;
  // An OR of hashed subqueries: Postgres filters by it before it runs the costly visibility check.
  const named = or(
    sql`${messagingConversations.id} IN (SELECT ${agentRequests.conversationId} FROM ${agentRequests} WHERE ${selected})`,
    sql`${messagingConversations.id}::text IN (SELECT ${targets} FROM ${agentRequests} WHERE ${selected})`,
    visibleConversationId ? eq(messagingConversations.id, visibleConversationId) : undefined,
  );
  const visible = db.$with("visible").as(
    db
      .select({ id: messagingConversations.id })
      .from(messagingConversations)
      .where(and(named, visibleConversations(db, identity))),
  );
  const visibleIds = sql`(SELECT ${visible.id} FROM ${visible})`;
  const place = alias(messagingConversations, "place");
  const rows = yield* step(() =>
    db
      .with(visible)
      .select({
        request: {
          id: agentRequests.id,
          userAgentId: agentRequests.userAgentId,
          sessionKey: agentRequests.sessionKey,
          turnId: agentRequests.turnId,
          kind: agentRequests.kind,
          mode: agentRequests.mode,
          anchorMessageId: agentRequests.anchorMessageId,
          conversationId: agentRequests.conversationId,
          threadId: agentRequests.threadId,
          payload: agentRequests.payload,
          proposedAction: agentRequests.proposedAction,
          actionHash: agentRequests.actionHash,
          targetBasis: agentRequests.targetBasis,
          response: agentRequests.response,
          outcome: agentRequests.outcome,
          status: agentRequests.status,
          createdAt: agentRequests.createdAt,
          resolvedAt: agentRequests.resolvedAt,
          expiresAt: agentRequests.expiresAt,
        },
        agent: {
          actorId: agentRequests.agentActorEntityId,
          name: userAgents.name,
          avatar: sql<AgentAvatarCode>`${userAgents.avatarCode}`,
          provider: userAgents.provider,
        },
        conversationKind: place.kind,
        deletedRecordIds: deletedTargets(agentRequests.targetBasis, agentRequests.organizationId),
        // Use the visible place's title without loading a second membership list for unnamed chats.
        conversationName: sql<string | null>`CASE WHEN ${place.id} IS NOT NULL THEN
        coalesce(${conversationName(place)}, (SELECT title FROM ${entities}
          WHERE entity_id=${place.subjectEntityId}
            AND organization_id=${place.organizationId}),
          CASE WHEN ${place.kind}='group' THEN 'Group conversation'
            WHEN ${place.kind}='agent_dm' AND EXISTS (
              SELECT 1 FROM ${messagingParticipants} p WHERE p.conversation_id=${place.id}
                AND p.actor_entity_id=${agentRequests.agentActorEntityId} AND p.organization_id=${place.organizationId}
                AND p.left_at IS NULL
            ) THEN ${userAgents.name}
            ELSE 'Direct conversation' END)
        END`,
        targetVisible: sql<boolean>`NOT EXISTS (
        SELECT 1 FROM ${targets} AS target(id) WHERE NOT target.id IN (SELECT ${visible.id}::text FROM ${visible})
      ) AND NOT EXISTS (
        SELECT 1 FROM jsonb_object_keys(${agentRequests.targetBasis}->'entities') AS resource(id)
        WHERE EXISTS (SELECT 1 FROM ${entities} live WHERE live.entity_id=resource.id::uuid
          AND live.organization_id=${agentRequests.organizationId} AND live.deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM ${actors} reader WHERE reader.user_id=${identity.userId}
          AND reader.entity_id IN (${entityReaders(identity.organizationId, sql`resource.id::uuid`)}))
      )`,
        usage: agentTurns.usage,
        source: sql<InboxSourceRef | null>`CASE WHEN ${agentRequests.kind}='proposal' THEN (
        SELECT source_ref FROM ${agentWorkItems}
        WHERE turn_id=${agentRequests.turnId} AND created_at <= ${agentRequests.createdAt}
          AND status NOT IN ('dropped','expired','superseded') AND source <> 'thread_context'
        ORDER BY created_at DESC, id DESC LIMIT 1) END`,
        evidence: sql<string | null>`(SELECT left(body, 240) FROM ${messagingMessages} m
        WHERE m.id=(${agentRequests.targetBasis}->>'sourceMessageId')::uuid
          AND m.conversation_id IN ${visibleIds}
          AND m.conversation_id::text=${agentRequests.targetBasis}->'messageConversations'->>m.id::text
          AND m.deleted_at IS NULL AND date_trunc('milliseconds', m.edited_at) IS NOT DISTINCT FROM
            (${agentRequests.targetBasis}->'messageEdits'->>m.id::text)::timestamptz)`,
      })
      .from(agentRequests)
      .innerJoin(userAgents, eq(userAgents.id, agentRequests.userAgentId))
      .leftJoin(
        agentTurns,
        and(
          eq(agentRequests.kind, "proposal"),
          eq(agentTurns.id, agentRequests.turnId),
          eq(agentTurns.userAgentId, agentRequests.userAgentId),
          eq(agentTurns.organizationId, agentRequests.organizationId),
        ),
      )
      .leftJoin(
        place,
        and(eq(place.id, agentRequests.conversationId), sql`${place.id} IN ${visibleIds}`),
      )
      .where(
        and(
          selected,
          visibleConversationId ? sql`${visibleConversationId}::uuid IN ${visibleIds}` : undefined,
        ),
      )
      .orderBy(desc(agentRequests.createdAt), desc(agentRequests.id))
      .limit(100),
  );
  return rows.map((row) => {
    const view = toRequestView(row);
    const basis = row.request.targetBasis;
    if (view.proposal && basis) {
      const { usage, source } = row;
      view.proposal.context = {
        whyNow: source ? wakeReason(source) : "This action needs your approval",
        evidence: row.evidence,
        records: Object.keys(basis.entities).length,
        messages: Object.keys(basis.messages ?? {}).length,
        turnTokens:
          usage?.totalTokens ??
          (usage?.inputTokens != null && usage.outputTokens != null
            ? usage.inputTokens + usage.outputTokens
            : null),
      };
    }
    return view;
  });
});

export function requestViews(...args: Parameters<typeof requestViewsEffect>) {
  return runWorkflow(requestViewsEffect(...args));
}

export const answerableBy = (event: "answer" | "decline" | "approve") =>
  and(
    inStates(agentRequests.status, requestMachine.from(event)),
    or(sql`${agentRequests.expiresAt} IS NULL`, gt(agentRequests.expiresAt, sql`now()`)),
  );
const answerableRequest = answerableBy("answer");

export function queryConversationRequests(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationId: string,
) {
  return requestViews(
    db,
    identity,
    or(
      and(
        eq(agentRequests.conversationId, conversationId),
        or(answerableRequest, gt(agentRequests.createdAt, sql`now() - interval '1 day'`)),
      ),
      and(
        eq(agentRequests.status, "executed"),
        sql`${agentRequests.outcome}->'receipt'->>'kind' = 'message'`,
        sql`${agentRequests.outcome}->'receipt'->>'conversationId' = ${conversationId}`,
      ),
    ),
    { visibleConversationId: conversationId },
  );
}
