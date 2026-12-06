import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { SessionIdentity } from "../../../../core/session/identity";
import { messagingConversations, type messagingMessages } from "../../../messaging/schema";
import {
  admitSubscriptionMatches,
  candidates,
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
) {
  const [record] = await db
    .select({
      entityId: entities.entityId,
      entityType: sql<EntityType>`${entities.entityType}`,
      accessEntityId: entities.accessEntityId,
      responsibleActorEntityId: entities.responsibleActorEntityId,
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
  if (!record) return [];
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

export async function routeMessage(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  message: Message,
  conversationKind: ConversationKind,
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
  if (conversationKind === "discussion")
    hints.push(
      ...(await admitComment(
        db,
        scope.organizationId,
        message,
        { actorEntityId: message.authorActorEntityId, kind: author.kind },
        new Set(items.map((item) => item.userAgentId)),
      )),
    );
  return hints;
}
