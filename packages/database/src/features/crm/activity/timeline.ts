import type { CrmInteractionRollupKind, CrmTimelineMode } from "@substrate/contracts/crm/input";

import { contactAffiliations } from "../../../core/contacts/companies.schema";
import { hasParticipant } from "../../../core/contacts/interactions/interaction-workspace.repository";
import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import {
  contactInteractions,
  interactionParticipants,
} from "../../../core/contacts/interactions/interactions.schema";
import { relatedLink } from "../../../core/links/repository";
import { entityLinks } from "../../../core/links/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { pageSize } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { presentInteractions } from "../../context/interactions/present";
import { crmDealContacts } from "../schema";
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";

type Options = {
  limit?: number;
  beforeOccurredAt?: string;
  beforeEntityId?: string;
  mode?: CrmTimelineMode;
};

export function interactionScope(
  context: RepositoryContext,
  entityType: CrmInteractionRollupKind,
  entityId: string | SQLWrapper,
  linkedOnly = false,
) {
  const { db, scope } = context;
  const linked = exists(
    db
      .select({ one: sql`1` })
      .from(entityLinks)
      .where(
        and(
          eq(entityLinks.organizationId, scope.organizationId),
          relatedLink(entityId, contactInteractions.entityId),
        ),
      ),
  );
  if (linkedOnly) return linked;
  const table = entityType === "company" ? contactAffiliations : crmDealContacts;
  return or(
    linked,
    hasParticipant(
      context,
      exists(
        db
          .select({ one: sql`1` })
          .from(table)
          .where(
            and(
              eq(table.organizationId, scope.organizationId),
              eq(
                entityType === "company"
                  ? contactAffiliations.companyEntityId
                  : crmDealContacts.dealEntityId,
                entityId,
              ),
              eq(table.contactEntityId, interactionParticipants.contactEntityId),
            ),
          ),
      ),
    ),
  )!;
}

async function scopeMembers(
  context: RepositoryContext,
  entityType: CrmInteractionRollupKind,
  entityId: string,
  linkedOnly: boolean,
) {
  const { db, scope } = context;
  const links = and(
    eq(entityLinks.organizationId, scope.organizationId),
    eq(entityLinks.relationType, "related_to"),
  );
  const linkedQuery = db
    .select({ id: entityLinks.targetEntityId })
    .from(entityLinks)
    .where(and(links, eq(entityLinks.sourceEntityId, entityId)))
    .union(
      db
        .select({ id: entityLinks.sourceEntityId })
        .from(entityLinks)
        .where(and(links, eq(entityLinks.targetEntityId, entityId))),
    );
  if (linkedOnly) {
    const linked = await linkedQuery;
    return { contactIds: [], interactionIds: linked.map((row) => row.id) };
  }
  const contactsQuery =
    entityType === "company"
      ? db
          .select({ id: contactAffiliations.contactEntityId })
          .from(contactAffiliations)
          .where(
            and(
              eq(contactAffiliations.organizationId, scope.organizationId),
              eq(contactAffiliations.companyEntityId, entityId),
            ),
          )
      : db
          .select({ id: crmDealContacts.contactEntityId })
          .from(crmDealContacts)
          .where(
            and(
              eq(crmDealContacts.organizationId, scope.organizationId),
              eq(crmDealContacts.dealEntityId, entityId),
            ),
          );
  const [linked, contactRows] = await Promise.all([linkedQuery, contactsQuery]);
  return {
    contactIds: contactRows.map((row) => row.id),
    interactionIds: linked.map((row) => row.id),
  };
}

export async function timeline(
  context: RepositoryContext,
  entityId: string,
  options: Options = {},
) {
  const access = await context.requireAccess(entityId, "view");
  const { entity } = access;
  if (Boolean(options.beforeOccurredAt) !== Boolean(options.beforeEntityId))
    throw new ValidationError("Supply both timeline cursor fields.");
  const before =
    options.beforeOccurredAt && options.beforeEntityId
      ? { occurredAt: new Date(options.beforeOccurredAt), entityId: options.beforeEntityId }
      : undefined;
  if (before && !Number.isFinite(before.occurredAt.getTime()))
    throw new ValidationError("Invalid timeline cursor.");
  if (entity.entityType === "contact")
    return presentInteractions(
      context,
      await contactInteractionRepository(context).listForContact(
        entityId,
        { limit: options.limit, before },
        access,
      ),
    );
  if (entity.entityType !== "company" && entity.entityType !== "deal")
    throw new AccessDeniedError();
  const { db, scope } = context;
  const { contactIds, interactionIds } = await scopeMembers(
    context,
    entity.entityType,
    entityId,
    options.mode === "linked",
  );
  if (!contactIds.length && !interactionIds.length) return [];
  const rows = await db
    .select(getTableColumns(contactInteractions))
    .from(contactInteractions)
    .where(
      and(
        eq(contactInteractions.organizationId, scope.organizationId),
        context.readable(contactInteractions.entityId, "view", "contact_interaction"),
        or(
          contactIds.length
            ? hasParticipant(context, inArray(interactionParticipants.contactEntityId, contactIds))
            : undefined,
          interactionIds.length ? inArray(contactInteractions.entityId, interactionIds) : undefined,
        ),
        before
          ? sql`(${contactInteractions.occurredAt}, ${contactInteractions.entityId}) < (${before.occurredAt.toISOString()}::timestamptz, ${before.entityId}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(contactInteractions.occurredAt), desc(contactInteractions.entityId))
    .limit(pageSize(options.limit));
  return presentInteractions(context, rows);
}
