import type { InboxReason, InboxSourceRef } from "@substrate/contracts/external-assistants";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import { recordTypes, type EntityType, type RecordType } from "@substrate/contracts/records";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import type { MessageTrigger } from "../../agent-work/admission/admission";
import { wakeKind } from "../../agent-work/admission/wake-kind";
import type { agentRequests } from "../../agent-work/requests/requests.schema";
import { liveAgentMember, visibleConversations } from "../../messaging/access";
import {
  messagingConversations,
  messagingParticipants,
  type messagingMessages,
} from "../../messaging/schema";
import { queueWakesFor, wakesQueued } from "../wake/queue";
import { externalInboxItems } from "./inbox.schema";
import { and, eq, exists, inArray, sql } from "drizzle-orm";
import { z } from "zod";

/**
 * The assistant a delivery is for, with what decides whether it receives work. `responsibleColumns`
 * names one when a record now has one.
 */
export const deliveryAssistant = z.object({
  assistantId: z.string(),
  actorId: z.string(),
  ownerUserId: z.string(),
  enabled: z.boolean(),
  deleted: z.boolean(),
});
export type DeliveryAssistant = z.infer<typeof deliveryAssistant>;

/** The external agent that `responsibleColumns` names; a harness agent is admitted instead. */
const responsibleExternal = z
  .object({
    kind: z.literal("external"),
    userAgentId: z.string(),
    actorId: z.string(),
    ownerUserId: z.string(),
    enabled: z.boolean(),
  })
  .transform(({ userAgentId, actorId, ownerUserId, enabled }) => ({
    assistantId: userAgentId,
    actorId,
    ownerUserId,
    enabled,
    // responsibleColumns reads only agents that are not deleted.
    deleted: false,
  }));

/** A change that made an assistant responsible for a record. `changedByUserId` is null for an agent. */
export type ExternalRecordTrigger = {
  organizationId: string;
  entityId: string;
  activityId: string;
  changedByUserId: string | null;
};

export type ExternalDeliveryInput =
  | {
      type: "message";
      trigger: MessageTrigger;
      facts: { assistant: DeliveryAssistant; mentioned: boolean };
    }
  | { type: "record"; trigger: ExternalRecordTrigger; facts: { assistant: DeliveryAssistant } };

export type ExternalDeliveryDecision =
  | {
      type: "deny";
      reason: "own_message" | "agent_author" | "not_owner" | "not_active" | "not_triggered";
    }
  | { type: "deliver"; reason: InboxReason; sourceRef: InboxSourceRef; dedupeKey: string };

export const inboxDedupeKeys = {
  message: (messageId: string) => `message:${messageId}`,
  record: (entityId: string, activityId: string) => `record:${entityId}:${activityId}`,
};

const active = (assistant: DeliveryAssistant) => assistant.enabled && !assistant.deleted;

/**
 * Only the owner gives an assistant work, as only the owner wakes an internal agent: a direct
 * message in its `agent_dm`, or a mention, in that order of precedence. Agent-authored messages and
 * agent changes never create work, so an assistant's own reply cannot start a loop.
 */
export function decideExternalDelivery(input: ExternalDeliveryInput): ExternalDeliveryDecision {
  const { assistant } = input.facts;
  if (input.type === "record") {
    const { trigger } = input;
    if (trigger.changedByUserId === null) return { type: "deny", reason: "agent_author" };
    if (trigger.changedByUserId !== assistant.ownerUserId)
      return { type: "deny", reason: "not_owner" };
    if (!active(assistant)) return { type: "deny", reason: "not_active" };
    return {
      type: "deliver",
      reason: "record_responsible",
      sourceRef: { entityId: trigger.entityId, activityIds: [trigger.activityId] },
      dedupeKey: inboxDedupeKeys.record(trigger.entityId, trigger.activityId),
    };
  }
  const { author, message, conversationKind } = input.trigger;
  if (author.kind === "agent")
    return {
      type: "deny",
      reason: author.actorEntityId === assistant.actorId ? "own_message" : "agent_author",
    };
  if (author.userId !== assistant.ownerUserId) return { type: "deny", reason: "not_owner" };
  if (!active(assistant)) return { type: "deny", reason: "not_active" };
  const kind = wakeKind({
    mentioned: input.facts.mentioned,
    directMessage: conversationKind === "agent_dm",
    disabled: [],
  });
  if (kind !== "mention" && kind !== "direct_message")
    return { type: "deny", reason: "not_triggered" };
  const sourceRef: InboxSourceRef = {
    messageId: message.id,
    conversationId: message.conversationId,
  };
  // The contract leaves threadId out for a top-level message.
  if (message.threadId) sourceRef.threadId = message.threadId;
  return {
    type: "deliver",
    reason: kind,
    sourceRef,
    dedupeKey: inboxDedupeKeys.message(message.id),
  };
}

export type Delivery = Extract<ExternalDeliveryDecision, { type: "deliver" }> & {
  organizationId: string;
  assistantId: string;
};

/**
 * One statement for the whole batch: the items, and a wake on each live wake channel of their
 * assistants (`queueWakesFor`). A cause that already has an item adds nothing. Signal URLs need
 * no write: their value is derived from the newest item.
 */
export async function insertItems(db: DatabaseExecutor, deliveries: Delivery[]) {
  if (!deliveries.length) return;
  const batch = deliveries.map((delivery) => ({
    organization_id: delivery.organizationId,
    assistant_id: delivery.assistantId,
    reason: delivery.reason,
    source_ref: delivery.sourceRef,
    dedupe_key: delivery.dedupeKey,
  }));
  const [row] = await db.execute<{ queued: number }>(sql`
    WITH written AS (
      INSERT INTO ${externalInboxItems} (organization_id, assistant_id, reason, source_ref, dedupe_key)
      SELECT organization_id, assistant_id, reason, source_ref, dedupe_key
      FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS batch(
        organization_id text, assistant_id uuid, reason text, source_ref jsonb, dedupe_key text)
      ON CONFLICT (assistant_id, dedupe_key) DO NOTHING
      RETURNING id, assistant_id
    ),
    queued AS (${queueWakesFor(sql.raw("written"))})
    SELECT count(*)::int AS queued FROM queued
  `);
  wakesQueued(db, row?.queued ?? 0);
}

/**
 * Creates inbox items for the external assistants a new message addresses. `routeMessage` calls
 * it in the transaction that inserts the message.
 *
 * Statements: 0 for an agent's message, for a message with no agent mention outside an
 * `agent_dm`, and for a direct message that an internal agent took (`agentAddressed`). Otherwise
 * 1 to read the candidate assistants, and 1 more to insert their items when any receives one. That
 * insert also queues their wakes: an assistant with a live wake channel adds no statement, and
 * one without it adds only an index probe inside the insert.
 * Returns the assistants the message addressed, which its subscriptions then skip.
 */
export async function deliverMessageToExternal(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: typeof messagingMessages.$inferSelect,
  conversationKind: ConversationKind,
  agentAddressed = false,
): Promise<Set<string>> {
  // routeMessage's rule: a scope with an actor is an agent's.
  if (scope.actorEntityId) return new Set();
  const direct = conversationKind === "agent_dm";
  const mentioned = new Set(
    messageReferences(message.body)
      .filter((reference) => reference.kind === "agent")
      .map((reference) => reference.id),
  );
  if (!mentioned.size && (!direct || agentAddressed)) return new Set();
  // The assistants that may hear the message, under the rules messageInputs uses for agents: a
  // live, active agent member, of the author, and for a discussion one its owner can read.
  const candidates = await db
    .select({
      assistantId: userAgents.id,
      actorId: actors.entityId,
      ownerUserId: userAgents.userId,
      enabled: userAgents.enabled,
      deleted: sql<boolean>`${userAgents.deletedAt} IS NOT NULL`,
    })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(
      userAgents,
      and(eq(userAgents.id, actors.userAgentId), eq(userAgents.kind, "external")),
    )
    .where(
      and(
        liveAgentMember(message.conversationId),
        eq(actors.organizationId, scope.organizationId),
        eq(userAgents.userId, scope.userId),
        direct ? undefined : inArray(actors.entityId, [...mentioned]),
        conversationKind === "discussion"
          ? exists(
              db
                .select({ id: messagingConversations.id })
                .from(messagingConversations)
                .where(
                  and(
                    eq(messagingConversations.id, message.conversationId),
                    visibleConversations(db, {
                      userId: userAgents.userId,
                      organizationId: actors.organizationId,
                    }),
                  ),
                ),
            )
          : undefined,
      ),
    );
  const trigger: MessageTrigger = {
    type: "message",
    organizationId: scope.organizationId,
    author: { kind: "human", userId: scope.userId },
    message,
    conversationKind,
  };
  const deliveries = candidates.flatMap((assistant) => {
    const decision = decideExternalDelivery({
      type: "message",
      trigger,
      facts: { assistant, mentioned: mentioned.has(assistant.actorId) },
    });
    return decision.type === "deliver"
      ? [
          {
            ...decision,
            organizationId: scope.organizationId,
            assistantId: assistant.assistantId,
          },
        ]
      : [];
  });
  await insertItems(db, deliveries);
  return new Set(deliveries.map((delivery) => delivery.assistantId));
}

/**
 * The result of an external agent's request, decided by its owner, as an `answer` or
 * `approval_result` inbox item with the request's thread when it has one. Through the inbox's own
 * insert, which also queues the agent's wake. A harness agent's result is admitted instead.
 */
export async function deliverRequestResultToInbox(
  db: DatabaseExecutor,
  request: Pick<
    typeof agentRequests.$inferSelect,
    "id" | "organizationId" | "userAgentId" | "conversationId" | "threadId" | "anchorMessageId"
  >,
  reason: "answer" | "approval_result",
) {
  const sourceRef: InboxSourceRef = { requestId: request.id };
  if (request.conversationId) sourceRef.conversationId = request.conversationId;
  if (request.threadId) sourceRef.threadId = request.threadId;
  if (request.anchorMessageId) sourceRef.messageId = request.anchorMessageId;
  await insertItems(db, [
    {
      type: "deliver",
      organizationId: request.organizationId,
      assistantId: request.userAgentId,
      reason,
      sourceRef,
      dedupeKey: `request:${request.id}`,
    },
  ]);
}

export type RecordedEvent = {
  id: string;
  entityId: string;
  entityType: EntityType;
  action: string;
  responsibleAgent: unknown;
  changedByUserId: string | null;
};

/**
 * The `record_responsible` items that recorded events create: one for each event that made an
 * assistant responsible for a record, its creation or its type's responsible change. Pure.
 */
export function responsibleDeliveries(
  organizationId: string,
  events: readonly RecordedEvent[],
): Delivery[] {
  return events.flatMap((event) => {
    const record: RecordType = recordTypes[event.entityType];
    const changed = record.responsible?.changed;
    if (changed === undefined || (event.action !== "created" && event.action !== changed))
      return [];
    const assistant = responsibleExternal.safeParse(event.responsibleAgent);
    if (!assistant.success) return [];
    const decision = decideExternalDelivery({
      type: "record",
      trigger: {
        organizationId,
        entityId: event.entityId,
        activityId: event.id,
        changedByUserId: event.changedByUserId,
      },
      facts: { assistant: assistant.data },
    });
    return decision.type === "deliver"
      ? [{ ...decision, organizationId, assistantId: assistant.data.assistantId }]
      : [];
  });
}

/**
 * Creates the `record_responsible` items of `responsibleDeliveries`. The activity writer read the
 * assistant in its insert, so this costs no statement unless an item is created: then 1 insert,
 * which also queues the item's wakes.
 */
export async function deliverResponsibleToExternal(
  ctx: RepositoryContext,
  events: readonly RecordedEvent[],
) {
  await insertItems(ctx.db, responsibleDeliveries(ctx.scope.organizationId, events));
}
