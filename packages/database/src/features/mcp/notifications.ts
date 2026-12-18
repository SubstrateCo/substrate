import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import { notificationPosition } from "@substrate/contracts/context/notification-groups";
import { isAccessNotification } from "@substrate/contracts/notifications/alerts";

import { entities } from "../../core/entities/schema";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { visibleConversationIds } from "../messaging/access";
import { messagingConversations } from "../messaging/schema";
import { createFeedService } from "../notifications/service";
import { and, eq, inArray } from "drizzle-orm";

const toolKinds: NonNullable<McpInput<"list_notifications">["kinds"]> = [
  "mention",
  "reply",
  "message",
  "assignment",
];

const badCursor = "Pass nextCursor from the previous result as cursor, or leave cursor out.";

/**
 * The owner's notification feed, read for their agent. The feed runs as the owner, so it shows
 * what the owner has not seen; agentCanOpen says which sources the agent itself can open.
 * Reading never marks anything as read.
 */
export function mcpNotificationTools(ctx: RepositoryContext, identity: SessionIdentity) {
  async function openable(entityIds: string[], conversationIds: string[]) {
    const [records, conversations] = await Promise.all([
      entityIds.length
        ? ctx.db
            .select({ id: entities.entityId })
            .from(entities)
            .where(
              and(
                eq(entities.organizationId, ctx.scope.organizationId),
                inArray(entities.entityId, entityIds),
                ctx.readable(entities.entityId),
              ),
            )
        : [],
      conversationIds.length
        ? ctx.db
            .select({ id: messagingConversations.id })
            .from(messagingConversations)
            .where(
              and(
                inArray(messagingConversations.id, conversationIds),
                inArray(messagingConversations.id, visibleConversationIds(ctx.db, identity)),
              ),
            )
        : [],
    ]);
    return new Set([...records, ...conversations].map((row) => row.id));
  }

  return {
    async list(input: McpInput<"list_notifications">): Promise<McpOutput<"list_notifications">> {
      if (input.cursor) {
        try {
          notificationPosition(input.cursor);
        } catch {
          throw new ValidationError(badCursor);
        }
      }
      const owner = { userId: identity.userId, organizationId: identity.organizationId };
      const page = await createFeedService(ctx.db, owner).groups({
        after: input.cursor,
        limit: input.limit,
        filter: input.unreadOnly ? "unread" : "all",
        // The tool names only these kinds; record updates stay out of it.
        kinds: (input.kinds ?? toolKinds).join(","),
      });
      const open = await openable(
        page.items.flatMap((item) => (item.entityId ? [item.entityId] : [])),
        page.items.flatMap((item) => (item.conversationId ? [item.conversationId] : [])),
      );
      return {
        items: page.items.flatMap(({ kind, ...item }) =>
          kind === "update" || kind === "reaction" || isAccessNotification(kind)
            ? []
            : [
                {
                  kind,
                  title: item.title,
                  createdAt: item.createdAt.toISOString(),
                  read: item.readAt !== null,
                  count: item.count,
                  unreadCount: item.unreadCount,
                  actorName: item.actorName,
                  excerpt: item.excerpt,
                  source: item.source,
                  conversationId: item.conversationId,
                  messageId: item.messageId,
                  threadId: item.threadId,
                  entityId: item.entityId,
                  entityType: item.entityType,
                  location: item.location,
                  agentCanOpen: open.has(item.entityId ?? item.conversationId ?? ""),
                },
              ],
        ),
        nextCursor: page.nextCursor,
      };
    },
  };
}
