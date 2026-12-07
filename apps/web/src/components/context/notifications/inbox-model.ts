import type { AttentionEntry } from "@substrate/contracts/agent-work/presentation/attention/inbox";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ContextTargetType } from "@substrate/contracts/context/input";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { NotificationKind } from "@substrate/contracts/notifications/alerts";

import type { KeyboardEvent } from "react";

import type { FilterValue } from "@/components/filters";
import { messageLink, recordLink, type RecordLink } from "@/lib/navigation/record-links";
import type { Focus } from "@/queries/attention/options";
import type { NotificationEvent, NotificationGroup } from "@/queries/context/notifications/groups";

export type Notification = {
  id: string;
  kind: NotificationKind;
  title: string;
  actorName: string | null;
  actorImage: string | null;
  actorAvatar?: AgentAvatarCode | null;
  source: {
    kind: "record" | ConversationKind;
    name: string;
    private?: boolean;
  };
  excerpt: string | null;
  /** How a record update changed the record. */
  change?: NotificationGroup["change"];
  entityType: ContextTargetType | null;
  link: RecordLink;
  read: boolean;
  createdAt: string;
  count?: number;
  unreadCount?: number;
  otherActorCount?: number;
  mixedKinds?: boolean;
};

export type FocusWork = Focus["work"][number];
export type FocusRoutine = Focus["routines"][number];
export type FocusInvitation = Focus["invitations"][number];
/** A Focus row with a detail pane. Messages for you open their source instead. */
export type FocusItem =
  | { kind: "decision"; entry: AttentionEntry }
  | { kind: "routine"; routine: FocusRoutine }
  | { kind: "work"; work: FocusWork }
  | { kind: "invitation"; invitation: FocusInvitation };

type NotificationFilterFieldId = "status" | "type";
export type NotificationFilters = FilterValue<NotificationFilterFieldId>;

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

export function navigateInboxRows(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 }[event.key];
  if (!step || !(event.target instanceof HTMLElement) || !event.target.matches("[data-inbox-row]"))
    return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-inbox-row]")];
  const index = rows.findIndex((row) => row === event.target);
  const nextIndex = index + step;
  if (nextIndex < 0) return;
  const next = rows.at(nextIndex);
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}
