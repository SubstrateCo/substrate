import type { PermissionLevel } from "@substrate/contracts/access/levels";
import type { ActivityAction } from "@substrate/contracts/activity";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ContextEntityType } from "@substrate/contracts/context/input";
import type { DealOutcome } from "@substrate/contracts/crm/input";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { NotificationKind } from "@substrate/contracts/notifications/alerts";
import { isAccessNotification } from "@substrate/contracts/notifications/alerts";
import { recordTypes } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

export interface FeedRow {
  id: string;
  kind: NotificationKind;
  readAt: Date | null;
  createdAt: Date;
  entityId: string | null;
  messageId: string | null;
  /** Set when the record is readable now. */
  work: { title: string; entityType: ContextEntityType; location: string | null } | null;
  /** Set when the message's conversation is visible now. */
  conversationId: string | null;
  /** The visible conversation, as the recipient sees it, and the message excerpt. */
  conversation: {
    name: string;
    kind: ConversationKind;
    private: boolean;
    excerpt: string;
  } | null;
  /** The thread root of a reply, or null for a top-level message. */
  threadId: string | null;
  /** Who acted: the message author or the person who assigned the task. */
  actorName: string | null;
  actorImage: string | null;
  /** Set when the actor is an agent. */
  actorAvatar: AgentAvatarCode | null;
  /** Set when the actor is an external assistant. */
  actorProvider: ExternalProvider | null;
  /** Whether the recipient's settings allow an operating system alert now. */
  alert: boolean;
  /** The action of the change a record notice is about, when its activity event is known. */
  activityAction: ActivityAction | null;
  /** The record's current task status or deal outcome. */
  recordState: TaskStatus | DealOutcome | null;
  accessLevel?: PermissionLevel | null;
  reactionEmoji?: string | null;
}

/**
 * What a record update says changed. The event does not store the new value, so a closing change
 * names how the record ended only while it is still in that state.
 */
function recordChange({ activityAction, recordState }: FeedRow) {
  if (activityAction === "assignee_changed" || activityAction === "owner_changed")
    return "reassigned" as const;
  if (
    activityAction === "status_changed" &&
    (recordState === "completed" || recordState === "canceled")
  )
    return recordState;
  if (activityAction === "stage_changed" && (recordState === "won" || recordState === "lost"))
    return recordState;
  return "updated" as const;
}

/** A feed row as the recipient sees it, or null when its target is no longer readable. */
export function toFeedItem(row: FeedRow) {
  const access: Pick<FeedRow, "accessLevel"> = {};
  if (isAccessNotification(row.kind))
    access.accessLevel = row.work ? (row.accessLevel ?? null) : null;
  const reaction: Pick<FeedRow, "reactionEmoji"> = {};
  if (row.kind === "reaction") reaction.reactionEmoji = row.reactionEmoji ?? null;
  const base = {
    id: row.id,
    kind: row.kind,
    readAt: row.readAt,
    createdAt: row.createdAt,
    actorName: row.actorName,
    actorImage: row.actorImage,
    actorAvatar: row.actorAvatar,
    actorProvider: row.actorProvider,
    alert: row.alert,
    ...reaction,
    ...access,
  };
  if (row.entityId) {
    if (!row.work) {
      if (!isAccessNotification(row.kind)) return null;
      return {
        ...base,
        title: "a resource you can’t open",
        entityId: null,
        entityType: null,
        location: null,
        conversationId: null,
        messageId: null,
        threadId: null,
        source: { kind: "record" as const, name: "Resource" },
        excerpt: null,
        change: null,
      };
    }
    return {
      ...base,
      title: row.work.title,
      entityId: row.entityId,
      entityType: row.work.entityType,
      location: row.work.location,
      conversationId: null,
      messageId: null,
      threadId: null,
      source: { kind: "record" as const, name: recordTypes[row.work.entityType].label },
      excerpt: null,
      change: row.kind === "update" ? recordChange(row) : null,
    };
  }
  if (!row.messageId || !row.conversationId || !row.conversation) return null;
  const titles = {
    mention: "You were mentioned",
    message: "New message",
    reaction: "New reaction to your message",
    reply: "New thread reply",
    assignment: "New thread reply",
    update: "New thread reply",
    access_granted: "Access granted",
    access_changed: "Access changed",
    access_removed: "Access removed",
    access_requested: "Access requested",
    access_denied: "Access denied",
  };
  return {
    ...base,
    title:
      row.kind === "reply" && row.conversation.kind === "discussion"
        ? "New comment"
        : titles[row.kind],
    entityId: null,
    entityType: null,
    location: null,
    conversationId: row.conversationId,
    messageId: row.messageId,
    threadId: row.threadId,
    source: {
      kind: row.conversation.kind,
      name: row.conversation.name,
      private: row.conversation.private,
    },
    excerpt: row.conversation.excerpt,
    change: null,
  };
}
