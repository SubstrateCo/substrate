import type { ContextEntityType } from "@substrate/contracts/context/input";
import type { InteractionProfileType } from "@substrate/contracts/context/interactions";

import { requireInteraction } from "../../../core/contacts/access";
import { companyProjections, contactProjections } from "../../../core/contacts/objects";
import { workspaceContacts } from "../../../core/contacts/workspace";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { visibleConversations } from "../../messaging/access";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { relatedRecords, type RelatedRecord } from "../records/related";
import { messageEntityReferences } from "../schema";
import { presentInteraction } from "./present";
import { and, eq, isNull } from "drizzle-orm";

/** The records linked to an interaction or a profile, read with `related()`. */
async function connections(
  context: RepositoryContext,
  anchor: { entityId: string; entityType: ContextEntityType },
  { structure }: { structure: boolean },
): Promise<RelatedRecord[]> {
  const pages = await relatedRecords(context, anchor, 100, { structure });
  const structural = structure
    ? pages.structure.items.filter((record) => record.relation !== "interaction")
    : [];
  const seen = new Set(structural.map((record) => record.entityId));
  return [...structural, ...pages.links.items.filter((link) => !seen.has(link.entityId))];
}

async function readableSource(context: RepositoryContext, entityId: string) {
  const { db, scope } = context;
  if (!scope.userId) return null;
  const [source] = await db
    .select({
      conversationId: messageEntityReferences.conversationId,
      messageId: messageEntityReferences.messageId,
    })
    .from(messageEntityReferences)
    .innerJoin(
      messagingMessages,
      and(
        eq(messagingMessages.id, messageEntityReferences.messageId),
        eq(messagingMessages.conversationId, messageEntityReferences.conversationId),
      ),
    )
    .innerJoin(
      messagingConversations,
      and(
        eq(messagingConversations.id, messageEntityReferences.conversationId),
        eq(messagingConversations.organizationId, messageEntityReferences.organizationId),
      ),
    )
    .where(
      and(
        eq(messageEntityReferences.organizationId, scope.organizationId),
        eq(messageEntityReferences.entityId, entityId),
        eq(messageEntityReferences.entityType, "contact_interaction"),
        eq(messageEntityReferences.purpose, "source"),
        isNull(messagingMessages.deletedAt),
        visibleConversations(db, { ...scope, userId: scope.userId }),
      ),
    )
    .limit(1);
  return source ?? null;
}

export async function interactionRecordDetail(context: RepositoryContext, entityId: string) {
  const { interaction: record, access } = await requireInteraction(context, entityId);
  const [interaction, links, source] = await Promise.all([
    presentInteraction(context, record),
    connections(context, { entityId, entityType: "contact_interaction" }, { structure: false }),
    readableSource(context, entityId),
  ]);
  return { interaction, level: access.level, links, source };
}

export async function interactionProfileDetail(
  context: RepositoryContext,
  entityId: string,
  type: InteractionProfileType,
) {
  const entityType = type === "person" ? "contact" : "company";
  const access = await context.requireAccess(entityId, "edit", { type: entityType });
  const { contacts, companies } = workspaceContacts(context.scope.organizationId);
  const table = type === "person" ? contacts : companies;
  const [profile] = await context.db
    .select({
      summary:
        type === "person"
          ? contactProjections(context.scope.organizationId).full.notes
          : companyProjections(context.scope.organizationId).full.summary,
    })
    .from(table)
    .where(
      and(eq(table.organizationId, context.scope.organizationId), eq(table.entityId, entityId)),
    );
  if (!profile) throw new AccessDeniedError();
  return {
    ...profile,
    title: access.entity.title,
    entityId,
    type,
    level: access.level,
    connections: await connections(context, { entityId, entityType }, { structure: true }),
  };
}
