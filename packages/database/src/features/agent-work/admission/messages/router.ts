import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { deliverMessageToExternal } from "../../../external-assistants/inbox/delivery";
import {
  deliverCommentToSubscriptions,
  deliverConversationMessageToSubscriptions,
} from "../../../external-assistants/subscriptions/match";
import { externalRecordSubscribed } from "../../../external-assistants/subscriptions/probes";
import { messagingConversations, type messagingMessages } from "../../../messaging/schema";
import {
  admitSubscriptionMatches,
  candidates,
  conversationCandidates,
  eventAgentHops,
  groupMatches,
  subscriptionCovers,
  writerHeard,
  type EventWriter,
} from "../../subscriptions/events/match";
import { admit } from "../admission";
import { and, eq, sql } from "drizzle-orm";

type Message = typeof messagingMessages.$inferSelect;

/**
 * A message in a record's discussion reaches the agents subscribed to that record's comments,
 * under the rules of record events. Agents already receiving this message through message
 * admission do not also receive it through a subscription.
 */
async function admitComment(
  db: DatabaseExecutor,
  organizationId: string,
  message: Message,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
  addressedAssistants: ReadonlySet<string>,
) {
  const [found] = await db
    .select({
      entityId: entities.entityId,
      entityType: sql<EntityType>`${entities.entityType}`,
      accessEntityId: entities.accessEntityId,
      responsibleActorEntityId: entities.responsibleActorEntityId,
      externalSubscribed: externalRecordSubscribed(entities),
    })
    .from(messagingConversations)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, messagingConversations.organizationId),
        eq(entities.entityId, messagingConversations.subjectEntityId),
      ),
    )
    .where(
      and(
        eq(messagingConversations.id, message.conversationId),
        eq(messagingConversations.organizationId, organizationId),
      ),
    );
  if (!found) return [];
  const { externalSubscribed, ...record } = found;
  if (externalSubscribed)
    await deliverCommentToSubscriptions(
      db,
      organizationId,
      message,
      record,
      writer,
      addressedAssistants,
    );
  const matches = (await candidates(db, organizationId, [record]))
    .filter(
      (subscription) =>
        writerHeard(subscription, writer) &&
        !addressedAgents.has(subscription.userAgentId) &&
        subscriptionCovers(subscription, record) &&
        groupMatches(subscription, "comments"),
    )
    .map((subscription) => ({
      subscription,
      events: [{ messageId: message.id, entityId: record.entityId }],
    }));
  if (!matches.length) return [];
  const hops = await eventAgentHops(db, writer, message.originTurnId);
  return admitSubscriptionMatches(db, organizationId, matches, undefined, hops);
}

/**
 * A message in a channel or group reaches the agents subscribed to that conversation, top-level
 * or in a thread. The loop rules of record events apply. Agents already receiving this message
 * through message admission do not also receive it through a subscription.
 */
async function admitConversationMessage(
  db: DatabaseExecutor,
  message: Message,
  writer: EventWriter,
  addressedAgents: ReadonlySet<string>,
  addressedAssistants: ReadonlySet<string>,
) {
  const found = await conversationCandidates(db, message.conversationId);
  // The conversation's probe found a subscription: with no agent's, it is an assistant's.
  if (!found.length || found[0]!.externalSubscribed)
    await deliverConversationMessageToSubscriptions(db, message, writer, addressedAssistants);
  const matches = found
    .map((row) => {
      const { externalSubscribed: _, ...subscription } = row;
      return subscription;
    })
    .filter(
      (subscription) =>
        writerHeard(subscription, writer) && !addressedAgents.has(subscription.userAgentId),
    )
    .map((subscription) => ({
      subscription,
      events: [{ messageId: message.id, conversationId: message.conversationId }],
    }));
  if (!matches.length) return [];
  const hops = await eventAgentHops(db, writer, message.originTurnId);
  // A subscription is in its conversation's workspace, which may not be the writer's.
  const { organizationId } = matches[0]!.subscription;
  return admitSubscriptionMatches(db, organizationId, matches, undefined, hops);
}

/**
 * `subscribed` is whether an active subscription hears the conversation, read with the
 * conversation by `conversationSubscribed`. False: no subscription is looked for.
 */
export async function routeMessage(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: Message,
  conversationKind: ConversationKind,
  subscribed: boolean,
): Promise<RealtimeHint[]> {
  const author = scope.actorEntityId
    ? ({ kind: "agent", actorEntityId: scope.actorEntityId } as const)
    : ({ kind: "human", userId: scope.userId } as const);
  const { items, hints } = await admit(db, [
    {
      type: "message",
      organizationId: scope.organizationId,
      author,
      message,
      conversationKind,
    },
  ]);
  // An agent DM has one agent. When it took the message, no assistant is in the conversation.
  const assistants = await deliverMessageToExternal(
    db,
    scope,
    message,
    conversationKind,
    items.length > 0,
  );
  const writer: EventWriter = { actorEntityId: message.authorActorEntityId, kind: author.kind };
  const addressed = new Set(items.map((item) => item.userAgentId));
  if (conversationKind === "discussion")
    hints.push(
      ...(await admitComment(db, scope.organizationId, message, writer, addressed, assistants)),
    );
  if (subscribed && (conversationKind === "channel" || conversationKind === "group"))
    hints.push(...(await admitConversationMessage(db, message, writer, addressed, assistants)));
  return hints;
}
