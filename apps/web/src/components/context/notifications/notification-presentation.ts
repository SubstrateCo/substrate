import type { OptionalAppId } from "@substrate/contracts/apps";
import { recordTypes } from "@substrate/contracts/records";

import type { Notification } from "./notification-item";
import { messageLink, recordLink } from "@/lib/navigation/record-links";
import type { NotificationEvent, NotificationGroup } from "@/queries/context/notifications/groups";

export function showsNotification(
  item: Pick<NotificationEvent | NotificationGroup, "entityType">,
  enabled: (app: OptionalAppId) => boolean,
) {
  return !item.entityType || recordTypes[item.entityType].apps.every(enabled);
}

export function notificationPresentation(
  organizationId: string,
  item: NotificationEvent | NotificationGroup,
): Notification {
  return {
    ...item,
    read: "unreadCount" in item ? item.unreadCount === 0 : !!item.readAt,
    link: item.conversationId
      ? messageLink(organizationId, item.conversationId, item.messageId!)
      : recordLink(organizationId, {
          entityType: item.entityType!,
          entityId: item.entityId!,
          location: item.location,
        }),
  };
}
