import { contextEntityTypes } from "@substrate/contracts/context/input";
import { accessNotificationKinds } from "@substrate/contracts/notifications/alerts";

import {
  precomputedEntityReadable,
  type PrecomputedAccessColumns,
} from "../../core/permissions/visibility";
import type { SessionIdentity } from "../../core/session/identity";
import { precomputedConversationVisible } from "../messaging/access";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import { notifications } from "./schema";
import { inArray, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

type NotificationViewer = PrecomputedAccessColumns & {
  userId: string;
  memberCreatedAt: SQLWrapper;
  agentActorEntityId?: string;
};

/** Shared by the feed and grouped inbox queries over the viewer_access CTE. */
export function notificationViewer(scope: SessionIdentity): NotificationViewer {
  return {
    userId: scope.userId,
    agentActorEntityId: scope.actorEntityId,
    organizationId: sql`${scope.organizationId}`,
    permissionActorId: sql`viewer_access.permission_actor_id`,
    isMember: sql`viewer_access.is_member`,
    isAdmin: sql`viewer_access.is_admin`,
    memberCreatedAt: sql`viewer_access.member_created_at`,
    disabledTypesRef: sql`disabled_types`,
  };
}

export const ownParticipant = alias(messagingParticipants, "own_p");

export function notificationMessageJoins(
  viewer: NotificationViewer,
  entityId: SQLWrapper = notifications.entityId,
  messageId: SQLWrapper = notifications.messageId,
) {
  return sql`
    LEFT JOIN ${messagingMessages}
      ON ${entityId} IS NULL AND ${messagingMessages.id} = ${messageId}
    LEFT JOIN ${messagingConversations} ON ${messagingConversations.id} = ${messagingMessages.conversationId}
    LEFT JOIN ${messagingParticipants} own_p
      ON own_p.conversation_id = ${messagingConversations.id}
      AND own_p.actor_entity_id = ${viewer.permissionActorId}
      AND own_p.left_at IS NULL`;
}

/** Mentions and assignments always count. Replies and direct or group messages respect mute settings. */
export function directNotification(kind: SQLWrapper = notifications.kind) {
  return sql`(${kind} IN ('mention', 'assignment')
    OR (${kind} IN ('reply', 'message')
      AND (${kind} = 'reply' OR ${messagingConversations.kind} IN ('dm', 'agent_dm', 'group'))
      AND (own_p.conversation_id IS NULL
        OR (coalesce(own_p.notification_level, '') <> 'nothing'
          AND (own_p.notifications_muted_until IS NULL OR own_p.notifications_muted_until <= now())))))`;
}

/** Access notices remain as safe placeholders after access is lost. Other record notices do not. */
export function notificationVisible(
  viewer: NotificationViewer,
  { kind, entityId }: { kind: SQLWrapper; entityId: SQLWrapper } = notifications,
  joined?: { readable: SQLWrapper; entityType: SQLWrapper },
) {
  const recordVisible = joined
    ? sql`(${joined.readable} AND ${inArray(joined.entityType, contextEntityTypes)})`
    : precomputedEntityReadable(viewer, entityId, "view", contextEntityTypes);
  return sql`(
    (${entityId} IS NOT NULL AND (
      ${inArray(kind, accessNotificationKinds)}
      OR ${recordVisible}))
    OR (${entityId} IS NULL AND ${messagingConversations.id} IS NOT NULL
      AND ${messagingMessages.deletedAt} IS NULL
      AND ${precomputedConversationVisible({ ...viewer, ownParticipant })})
  )`;
}
