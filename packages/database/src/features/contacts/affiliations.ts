import { recordHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { workspaceContacts } from "../../core/contacts/workspace";
import { requireUnarchived } from "../../core/entities/archive";
import type { RepositoryContext } from "../../core/repository-context";
import { recordActivities } from "../activity/activity";
import { and, eq, ne } from "drizzle-orm";

export type AffiliationInput = {
  contactEntityId: string;
  companyEntityId: string;
  title: string;
  isPrimary: boolean;
};

/** Which companies a contact works at. Both records are shared with every member. */
export function affiliationRepository(context: RepositoryContext) {
  const org = context.scope.organizationId;
  const { contactAffiliations } = workspaceContacts(org);
  function changed(ctx: RepositoryContext, id: string, entityType: EntityType) {
    ctx.effects.hint(
      recordHint(org, { entityId: id, entityType }, ["detail", "activity", "related"]),
    );
  }
  async function requireAffiliationAccess(
    ctx: RepositoryContext,
    contactId: string,
    companyId: string,
  ) {
    const contact = await ctx.requireAccess(contactId, "edit", { type: "contact" });
    const company = await ctx.requireAccess(companyId, "edit", { type: "company" });
    return [contact, company];
  }
  const pair = (contactId: string, companyId: string) =>
    and(
      eq(contactAffiliations.organizationId, org),
      eq(contactAffiliations.contactEntityId, contactId),
      eq(contactAffiliations.companyEntityId, companyId),
    );
  return {
    async setAffiliation(input: AffiliationInput) {
      return context.transaction(async (ctx) => {
        for (const access of await requireAffiliationAccess(
          ctx,
          input.contactEntityId,
          input.companyEntityId,
        ))
          requireUnarchived(access.entity);
        const [previous] = await ctx.db
          .select()
          .from(contactAffiliations)
          .where(pair(input.contactEntityId, input.companyEntityId));
        if (input.isPrimary) {
          await ctx.touch(input.contactEntityId);
          await ctx.db
            .update(contactAffiliations)
            .set({ isPrimary: false })
            .where(
              and(
                eq(contactAffiliations.organizationId, org),
                eq(contactAffiliations.contactEntityId, input.contactEntityId),
                eq(contactAffiliations.isPrimary, true),
                ne(contactAffiliations.companyEntityId, input.companyEntityId),
              ),
            );
        }
        const [row] = await ctx.db
          .insert(contactAffiliations)
          .values({
            organizationId: org,
            contactEntityId: input.contactEntityId,
            companyEntityId: input.companyEntityId,
            title: input.title,
            isPrimary: input.isPrimary,
          })
          .onConflictDoUpdate({
            target: [
              contactAffiliations.organizationId,
              contactAffiliations.contactEntityId,
              contactAffiliations.companyEntityId,
            ],
            set: { title: input.title, isPrimary: input.isPrimary },
          })
          .returning();
        changed(ctx, input.contactEntityId, "contact");
        changed(ctx, input.companyEntityId, "company");
        if (!previous || previous.title !== input.title || previous.isPrimary !== input.isPrimary)
          await recordActivities(ctx, [
            {
              entityId: input.contactEntityId,
              action: previous ? "updated" : "context_linked",
              changedFields: ["affiliation"],
              relatedEntityId: input.companyEntityId,
            },
            {
              entityId: input.companyEntityId,
              action: previous ? "updated" : "context_linked",
              changedFields: ["affiliation"],
              relatedEntityId: input.contactEntityId,
            },
          ]);
        return row!;
      });
    },
    async removeAffiliation(contactId: string, companyId: string) {
      return context.transaction(async (ctx) => {
        await requireAffiliationAccess(ctx, contactId, companyId);
        const removed = await ctx.db
          .delete(contactAffiliations)
          .where(pair(contactId, companyId))
          .returning({ id: contactAffiliations.id });
        changed(ctx, contactId, "contact");
        changed(ctx, companyId, "company");
        if (removed.length)
          await recordActivities(ctx, [
            {
              entityId: contactId,
              action: "context_unlinked",
              changedFields: ["affiliation"],
              relatedEntityId: companyId,
            },
            {
              entityId: companyId,
              action: "context_unlinked",
              changedFields: ["affiliation"],
              relatedEntityId: contactId,
            },
          ]);
      });
    },
  };
}
