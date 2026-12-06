import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { ConversationKind } from "@substrate/contracts/messaging/input";

import type { listConversations } from "@/api/messaging/requests";

export type Conversation = Awaited<ReturnType<typeof listConversations>>[number] & {
  unreadCount?: number;
  mentionCount?: number;
  /** Unread messages that earn a number badge; the rest only bold the conversation. */
  badgeCount?: number;
};

export type ConversationMember = Omit<
  Conversation["members"][number],
  "agentId" | "ownerUserId" | "external" | "organizationId"
> & {
  agentId?: string | null;
  ownerUserId?: string | null;
  external?: boolean;
};

export type ConversationVisibility = {
  kind: ConversationKind;
  private?: boolean;
};

export function conversationLabel({
  name,
  kind,
  private: locked,
}: ConversationVisibility & { name: string }): string {
  return kind === "channel" && !locked ? `#${name}` : name;
}

export function conversationTextLabel(
  conversation: Pick<Conversation, "name" | "kind" | "private"> &
    Partial<Pick<Conversation, "subject">>,
): string {
  return conversationLabel({ ...conversation, name: conversationName(conversation) });
}
