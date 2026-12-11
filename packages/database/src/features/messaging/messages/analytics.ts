import type { RepositoryContext } from "../../../core/repository-context";
import type { messagingConversations, messagingMessages } from "../schema";
import { randomUUID } from "node:crypto";

export function trackMessages(
  ctx: RepositoryContext,
  event: MessageAnalyticsFact["event"],
  messages: (typeof messagingMessages.$inferSelect)[],
  conversation: Pick<
    typeof messagingConversations.$inferSelect,
    "kind" | "organizationId" | "subjectEntityId" | "private"
  >,
  options: {
    attachmentCount?: number;
    referencedAgentIds?: string[];
    system?: boolean;
  } = {},
) {
  for (const message of messages) {
    let timestamp = message.createdAt;
    if (event === "message_edited") timestamp = message.editedAt!;
    if (event === "message_deleted") timestamp = message.deletedAt!;
    ctx.effects.track({
      kind: "message",
      event,
      id: event === "message_sent" ? message.id : randomUUID(),
      timestamp,
      organizationId: message.authorOrganizationId,
      message: {
        id: message.id,
        conversationId: message.conversationId,
        conversationOrganizationId: conversation.organizationId,
        conversationType: conversation.kind,
        private: conversation.private,
        subjectEntityId: conversation.subjectEntityId,
        authorActorEntityId: message.authorActorEntityId,
        threadId: message.threadId,
        originTurnId: message.originTurnId,
        referencedAgentIds: [...new Set(options.referencedAgentIds ?? [])],
        attachmentCount: options.attachmentCount ?? 0,
        system: options.system ?? false,
      },
    });
  }
}
import type { MessageAnalyticsFact } from "../../../core/analytics";
