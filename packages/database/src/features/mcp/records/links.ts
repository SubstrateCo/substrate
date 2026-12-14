import {
  linkPreview,
  type linkKinds,
  type McpOutput,
  type RecordDetail,
} from "@substrate/contracts/agent-tools/tools";
import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";
import type { RelationDirection } from "@substrate/contracts/records/relations";

import { joinActorAccount } from "../../../core/actors/joined-profile";
import { entities } from "../../../core/entities/schema";
import { entityLinks } from "../../../core/links/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { joinReferenceMessages } from "../../context/records/related";
import { messageEntityReferences } from "../../context/schema";
import { contextTargetsOf } from "../../context/target-page";
import { visibleConversations } from "../../messaging/access";
import { messagingMessages } from "../../messaging/schema";
import { excerpt, iso, messageRef } from "../formatting";
import { actorSelection } from "../messaging/authors";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

type LinkKind = (typeof linkKinds)[number];
type Purpose = (typeof messageEntityReferences.$inferSelect)["purpose"];
type RecordLinks = RecordDetail<"project">["linked"];
type MessageRecord = McpOutput<"read_thread">["root"]["records"][number];
const kinds: Record<Purpose, LinkKind> = {
  source: "origin",
  mention: "mention",
  association: "attachment",
  discussion: "discussion",
};
const purposes: Record<LinkKind, Purpose> = {
  origin: "source",
  mention: "mention",
  attachment: "association",
  discussion: "discussion",
};

export async function recordsOfMessages(
  ctx: RepositoryContext,
  messageIds: string[],
): Promise<Map<string, MessageRecord[]>> {
  const result = new Map<string, MessageRecord[]>();
  if (!messageIds.length) return result;
  const rows = await ctx.db
    .select({
      messageId: messageEntityReferences.messageId,
      id: messageEntityReferences.entityId,
      purpose: messageEntityReferences.purpose,
    })
    .from(messageEntityReferences)
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .where(
      and(
        eq(messageEntityReferences.organizationId, ctx.scope.organizationId),
        inArray(messageEntityReferences.messageId, messageIds),
        inArray(messageEntityReferences.entityType, contextEntityTypes),
        isNull(messagingMessages.deletedAt),
        ctx.readable(messageEntityReferences.entityId),
      ),
    )
    .orderBy(asc(messageEntityReferences.createdAt), asc(messageEntityReferences.entityId));
  const targets = await contextTargetsOf(
    ctx,
    rows.map((row) => row.id),
  );
  for (const row of rows) {
    const target = targets.get(row.id);
    if (!target) continue;
    const records = result.get(row.messageId) ?? [];
    records.push({
      type: target.entityType,
      id: row.id,
      title: target.title,
      kind: kinds[row.purpose],
    });
    result.set(row.messageId, records);
  }
  return result;
}

function messageLinks(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  entityId: string,
  kind?: LinkKind,
) {
  const { db, scope } = ctx;
  const references = and(
    eq(messageEntityReferences.organizationId, scope.organizationId),
    eq(messageEntityReferences.entityId, entityId),
    kind ? eq(messageEntityReferences.purpose, purposes[kind]) : undefined,
  );
  return {
    /** The newest references, and how many there are in all (from the same statement). */
    async page(limit: number) {
      const messages = db
        .select({
          purpose: messageEntityReferences.purpose,
          id: messagingMessages.id,
          conversationId: messagingMessages.conversationId,
          threadId: messagingMessages.threadId,
          author: actorSelection,
          body: sql<string>`case when ${messagingMessages.deletedAt} is not null then 'Message deleted' else ${messagingMessages.body} end`,
          createdAt: messagingMessages.createdAt,
          // Window functions run before LIMIT, so this counts every visible reference.
          total: sql<number>`count(*) over ()`.mapWith(Number),
        })
        .from(messageEntityReferences)
        .$dynamic();
      const rows = await joinActorAccount(joinReferenceMessages(messages))
        .where(and(references, visibleConversations(db, identity)))
        .orderBy(
          desc(messageEntityReferences.createdAt),
          desc(messageEntityReferences.messageId),
          desc(messageEntityReferences.purpose),
        )
        .limit(limit);
      return {
        items: rows.map((row) => ({
          ...messageRef(row),
          author: row.author,
          ...excerpt(row.body, 300),
          createdAt: iso(row.createdAt),
          kind: kinds[row.purpose],
        })),
        total: rows[0]?.total ?? 0,
      };
    },
  };
}

function recordLinks(
  ctx: RepositoryContext,
  entityId: string,
  types: readonly ContextEntityType[],
) {
  const { db, scope } = ctx;
  const opposite = sql<string>`case when ${entityLinks.sourceEntityId} = ${entityId}
    then ${entityLinks.targetEntityId} else ${entityLinks.sourceEntityId} end`;
  return {
    /** The newest links, and how many readable links there are in all (from the same statement). */
    async page(limit: number) {
      const rows = await db
        .select({
          id: entities.entityId,
          sourceEntityId: entityLinks.sourceEntityId,
          relation: entityLinks.relationType,
          // Window functions run before LIMIT, so this counts every readable link.
          total: sql<number>`count(*) over ()`.mapWith(Number),
        })
        .from(entityLinks)
        .innerJoin(
          entities,
          and(eq(entities.organizationId, scope.organizationId), eq(entities.entityId, opposite)),
        )
        .where(
          and(
            eq(entityLinks.organizationId, scope.organizationId),
            or(eq(entityLinks.sourceEntityId, entityId), eq(entityLinks.targetEntityId, entityId)),
            inArray(entities.entityType, types),
            ctx.readable(entities.entityId),
          ),
        )
        .orderBy(
          desc(entityLinks.createdAt),
          desc(entityLinks.sourceEntityId),
          desc(entityLinks.targetEntityId),
          desc(entityLinks.relationType),
        )
        .limit(limit);
      const targets = await contextTargetsOf(
        ctx,
        rows.map((row) => row.id),
      );
      return {
        items: rows.flatMap((row) => {
          const other = targets.get(row.id);
          if (!other) return [];
          let direction: RelationDirection = "none";
          if (row.relation !== "related_to")
            direction = row.sourceEntityId === entityId ? "outgoing" : "incoming";
          return [
            {
              type: other.entityType,
              id: row.id,
              title: other.title,
              relation: row.relation,
              direction,
            },
          ];
        }),
        total: rows[0]?.total ?? 0,
      };
    },
  };
}

export async function linkSummary(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  entityId: string,
  exclude: readonly ContextEntityType[] = [],
): Promise<RecordLinks> {
  const messages = messageLinks(ctx, identity, entityId);
  const records = recordLinks(
    ctx,
    entityId,
    contextEntityTypes.filter((type) => !exclude.includes(type)),
  );
  const messagePage = await messages.page(linkPreview.messages);
  const recordPage = await records.page(linkPreview.records);
  return {
    messages: messagePage.items,
    messageCount: messagePage.total,
    records: recordPage.items,
    recordCount: recordPage.total,
  };
}
