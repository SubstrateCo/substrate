import { hasParticipant } from "../../../core/contacts/interactions/interaction-workspace.repository";
import { workspaceContacts } from "../../../core/contacts/workspace";
import { relatedLink } from "../../../core/links/repository";
import { entityLinks } from "../../../core/links/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { and, eq, exists, or, sql, type SQLWrapper } from "drizzle-orm";

export function companyInteractionScope(
  context: RepositoryContext,
  entityId: string | SQLWrapper,
  linkedOnly = false,
) {
  const { db, scope } = context;
  const { contactAffiliations, contactInteractions, interactionParticipants } = workspaceContacts(
    scope.organizationId,
  );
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
  return or(
    linked,
    hasParticipant(
      context,
      exists(
        db
          .select({ one: sql`1` })
          .from(contactAffiliations)
          .where(
            and(
              eq(contactAffiliations.organizationId, scope.organizationId),
              eq(contactAffiliations.companyEntityId, entityId),
              eq(contactAffiliations.contactEntityId, interactionParticipants.contactEntityId),
            ),
          ),
      ),
    ),
  )!;
}
