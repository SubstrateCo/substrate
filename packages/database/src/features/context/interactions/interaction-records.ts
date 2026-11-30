import type { ContextTargetType } from "@substrate/contracts/context/input";
import type { InteractionProfileType } from "@substrate/contracts/context/interactions";

import { requireInteraction } from "../../../core/contacts/access";
import { companies } from "../../../core/contacts/companies.schema";
import { contacts } from "../../../core/contacts/schema";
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
  anchor: { entityId: string; entityType: ContextTargetType },
  { structure }: { structure: boolean },
): Promise<RelatedRecord[]> {
  const pages = await relatedRecords(context, anchor, 100);
  // A profile lists its interactions on its own, so the map leaves them out.
  const structural = structure
    ? pages.structure.items.filter((record) => record.relation !== "interaction")
    : [];
  return [
    ...structural,
    ...pages.links.items.filter(
      (link) => !structural.some((record) => record.entityId === link.entityId),
    ),
  ];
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
  return {
    interaction: await presentInteraction(context, record),
    level: access.level,
    links: await connections(
      context,
      { entityId, entityType: "contact_interaction" },
      { structure: false },
    ),
    source: await readableSource(context, entityId),
  };
}

export async function interactionProfileDetail(
  context: RepositoryContext,
  entityId: string,
  type: InteractionProfileType,
) {
  const entityType = type === "person" ? "contact" : "company";
  const access = await context.requireAccess(entityId, "edit", { type: entityType });
  const table = type === "person" ? contacts : companies;
  const [profile] = await context.db
    .select({
      summary: type === "person" ? contacts.notes : companies.summary,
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
