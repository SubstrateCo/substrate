import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ContextTargetType } from "@substrate/contracts/context/input";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { NotificationKind } from "@substrate/contracts/notifications/alerts";
import { recordTypes } from "@substrate/contracts/records";

export interface FeedRow {
  id: string;
  kind: NotificationKind;
  readAt: Date | null;
  createdAt: Date;
  entityId: string | null;
  messageId: string | null;
  /** Set when the record is readable now. */
  work: { title: string; entityType: ContextTargetType; location: string | null } | null;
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
  /** Whether the recipient's settings allow an operating system alert now. */
  alert: boolean;
}

/** A feed row as the recipient sees it, or null when its target is no longer readable. */
export function toFeedItem(row: FeedRow) {
  const base = {
    id: row.id,
    kind: row.kind,
    readAt: row.readAt,
    createdAt: row.createdAt,
    actorName: row.actorName,
    actorImage: row.actorImage,
    actorAvatar: row.actorAvatar,
    alert: row.alert,
  };
  if (row.entityId) {
    if (!row.work) return null;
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
    };
  }
  if (!row.messageId || !row.conversationId || !row.conversation) return null;
  const titles = {
    mention: "You were mentioned",
    message: "New message",
    reply: "New thread reply",
    assignment: "New thread reply",
  };
  return {
    ...base,
    title: titles[row.kind],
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
  };
}
