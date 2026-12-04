import type { RecordArchiveFilter } from "@substrate/contracts/crm/input";
import { recordHint } from "@substrate/contracts/realtime";

import { companies, contactAffiliations } from "../../core/contacts/companies.schema";
import { contactProfileInput, parseInput, type ContactInput } from "../../core/contacts/inputs";
import { contactDetailRows } from "../../core/contacts/details/profile";
import { contactHeader, contactHeaderOn, contactRecord } from "../../core/contacts/record";
import { companyHeader, companyHeaderOn, companyRecord } from "../../core/contacts/record";
import { contactRepository } from "../../core/contacts/repository";
import { contacts } from "../../core/contacts/schema";
import { archiveFilter, requireUnarchived, setArchived } from "../../core/entities/archive";
import {
  entityCursor,
  pageSize,
  type PermissionLevel,
  type RepositoryContext,
} from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { affiliationRepository } from "./affiliations";
import { mutateContactDetail } from "./contact-detail-actions";
import { and, asc, eq, gt, ilike, sql } from "drizzle-orm";

export function contactApplicationRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  function changed(ctx: RepositoryContext, id: string) {
    ctx.effects.hint(
      recordHint(org, { entityId: id, entityType: "contact" }, ["detail", "activity", "related"]),
    );
  }
  return {
    ...contactRepository(context),
    ...affiliationRepository(context),
    mutateContactDetail: (input: Parameters<typeof mutateContactDetail>[1]) =>
      mutateContactDetail(context, input),
    createContact: (input: ContactInput) =>
      context.transaction(async (ctx) => {
        const row = await contactRepository(ctx).create(input);
        await recordActivity(ctx, { entityId: row.entityId, action: "created" });
        changed(ctx, row.entityId);
        return row;
      }),
    updateContact(id: string, input: Partial<ContactInput>) {
      const value = parseInput(contactProfileInput.partial(), input);
      return context.transaction(async (ctx) => {
        const repo = contactRepository(
          ctx,
          await ctx.requireAccess(id, "edit", { type: "contact" }),
        );
        const previous = await repo.get(id);
        requireUnarchived(previous);
        // SAFETY: parsing above strips unknown keys; every own key belongs to ContactInput.
        const changedFields = (Object.keys(value) as (keyof typeof value)[]).filter(
          (key) => value[key] !== undefined && value[key] !== previous[key],
        );
        if (!changedFields.length) {
          return previous;
        }
        const row = await repo.updateChanged(id, value, previous);
        if (!row) return repo.get(id);
        changed(ctx, id);
        await recordActivity(ctx, { entityId: id, action: "updated", changedFields });
        return row;
      });
    },
    async listContacts(
      options: {
        limit?: number;
        afterEntityId?: string;
        search?: string;
        archived?: RecordArchiveFilter;
      } = {},
    ) {
      const afterEntityId = entityCursor(options.afterEntityId);
      return db
        .select({ contact: contactRecord, archivedAt: contactHeader.archivedAt })
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn)
        .where(
          and(
            eq(contacts.organizationId, org),
            context.readable(contacts.entityId, "view", "contact"),
            afterEntityId ? gt(contacts.entityId, afterEntityId) : undefined,
            options.search
              ? ilike(contactHeader.title, `%${options.search.replace(/[\\%_]/g, "\\$&")}%`)
              : undefined,
            archiveFilter(contactHeader, options.archived),
          ),
        )
        .orderBy(asc(contacts.entityId))
        .limit(pageSize(options.limit));
    },
    async getContact(id: string) {
      const [row] = await db
        .select({
          profile: contactRecord,
          level: sql<PermissionLevel>`${context.accessLevel(contacts.entityId)}`,
          archivedAt: contactHeader.archivedAt,
        })
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn)
        .where(
          and(
            eq(contacts.organizationId, org),
            eq(contacts.entityId, id),
            context.readable(contacts.entityId, "view", "contact"),
          ),
        );
      if (!row) throw new AccessDeniedError();
      const rows = contactDetailRows(context, id);
      const [identifiers, addresses, urls] = await Promise.all([
        rows.identifiers(),
        rows.addresses(),
        rows.urls(),
      ]);
      const detail = { profile: row.profile, identifiers, addresses, urls };
      const affiliations = await db
        .select({ affiliation: contactAffiliations, company: companyRecord })
        .from(contactAffiliations)
        .innerJoin(
          companies,
          and(
            eq(companies.organizationId, contactAffiliations.organizationId),
            eq(companies.entityId, contactAffiliations.companyEntityId),
          ),
        )
        .innerJoin(companyHeader, companyHeaderOn)
        .where(
          and(
            eq(contactAffiliations.organizationId, org),
            eq(contactAffiliations.contactEntityId, id),
            context.readable(companies.entityId, "view", "company"),
          ),
        );
      return {
        ...detail,
        affiliations,
        archivedAt: row.archivedAt ?? null,
        level: row.level,
      };
    },
    archive(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireAccess(id, "edit", { type: "contact" });
        const written = await setArchived(ctx, access, archived);
        if (written) {
          changed(ctx, id);
          await recordActivity(ctx, {
            entityId: id,
            action: archived ? "archived" : "restored",
          });
        }
        return { entityId: id };
      });
    },
  };
}
