import { contactDetailRows } from "../../core/contacts/details/profile";
import { contactProfileInput, type ContactInput } from "../../core/contacts/inputs";
import { companyProjections, contactObject, contactProjections } from "../../core/contacts/objects";
import {
  companyHeader,
  companyHeaderOn,
  contactHeader,
  contactHeaderOn,
} from "../../core/contacts/record";
import { contactRepository } from "../../core/contacts/repository";
import { workspaceContacts } from "../../core/contacts/workspace";
import { archiveFilter, requireUnarchived, setArchived } from "../../core/entities/archive";
import { prepareObjectPatch, readObjectValues } from "../../core/objects";
import { requireActiveFields } from "../../core/objects/availability";
import { objectChanges } from "../../core/objects/events";
import {
  entityCursor,
  pageSize,
  type PermissionLevel,
  type RepositoryContext,
} from "../../core/repository-context";
import { containsText } from "../../core/search/matching";
import { parseInput } from "../../core/validation";
import { AccessDeniedError } from "../../errors";
import { recordContactActivity } from "./activity";
import { affiliationRepository } from "./affiliations";
import type { RecordListOptions } from "./companies";
import { mutateContactDetail } from "./contact-detail-actions";
import { namePage } from "./name-page";
import { and, asc, eq, exists, gt, inArray, or, sql } from "drizzle-orm";
import type { SelectedFieldsFlat } from "drizzle-orm/pg-core";

export function contactApplicationRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  const { companies, contacts, contactAffiliations, contactIdentifiers } = workspaceContacts(org);
  const definition = contactObject(org);
  const projection = contactProjections(org);
  const companyProjection = companyProjections(org);
  /** Scope and cursor rules are shared by full and directory pages. */
  function listWhere(options: RecordListOptions, page?: ReturnType<typeof namePage>) {
    const afterEntityId = entityCursor(options.afterEntityId);
    return and(
      eq(contacts.organizationId, org),
      context.readable(contacts.entityId, "view", "contact"),
      page?.after,
      !page && afterEntityId ? gt(contacts.entityId, afterEntityId) : undefined,
      options.search
        ? or(
            containsText(contactHeader.title, options.search),
            options.sort === "name"
              ? exists(
                  db
                    .select({ id: contactIdentifiers.id })
                    .from(contactIdentifiers)
                    .where(
                      and(
                        eq(contactIdentifiers.organizationId, org),
                        eq(contactIdentifiers.contactEntityId, contacts.entityId),
                        or(
                          containsText(contactIdentifiers.value, options.search),
                          containsText(contactIdentifiers.normalizedValue, options.search),
                        ),
                      ),
                    ),
                )
              : undefined,
            options.sort === "name"
              ? exists(
                  db
                    .select({ id: contactAffiliations.id })
                    .from(contactAffiliations)
                    .innerJoin(
                      companies,
                      and(
                        eq(companies.organizationId, contactAffiliations.organizationId),
                        eq(companies.entityId, contactAffiliations.companyEntityId),
                      ),
                    )
                    .innerJoin(companyHeader, companyHeaderOn(companies))
                    .where(
                      and(
                        eq(contactAffiliations.organizationId, org),
                        eq(contactAffiliations.contactEntityId, contacts.entityId),
                        context.readable(companies.entityId, "view", "company"),
                        archiveFilter(companyHeader, "active"),
                        containsText(companyHeader.title, options.search),
                      ),
                    ),
                )
              : undefined,
          )
        : undefined,
      archiveFilter(contactHeader, options.archived),
    );
  }
  function updateContact(id: string, input: Partial<ContactInput>) {
    const value = parseInput(contactProfileInput.partial(), input);
    return context.transaction(async (ctx) => {
      const access = await ctx.requireAccess(id, "edit", { type: "contact" });
      const repo = contactRepository(ctx, access);
      const previous = await repo.get(id);
      requireUnarchived(previous);
      const before = readObjectValues(definition, previous);
      const plan = prepareObjectPatch(definition, before, value);
      // SAFETY: This definition contains exactly the native descriptive ContactInput fields.
      const changedFields = plan.changes.map((change) => change.fieldId as keyof typeof value);
      if (!changedFields.length) {
        await requireActiveFields(ctx, "contact", { notes: value.notes });
        return previous;
      }
      const row = await repo.updateChanged(id, plan.normalized, previous);
      if (!row) return repo.get(id);
      await recordContactActivity(ctx, access.entity, {
        action: "updated",
        changedFields,
        objectChanges: objectChanges(definition, before, plan.normalized),
      });
      return row;
    });
  }
  async function listPage<Selection extends SelectedFieldsFlat>(
    contact: Selection,
    options: RecordListOptions = {},
  ) {
    const page =
      options.sort === "name"
        ? namePage(
            context,
            "contact",
            contactHeader.title,
            contacts.entityId,
            options.afterEntityId,
          )
        : undefined;
    return db
      .select({ contact, archivedAt: contactHeader.archivedAt })
      .from(contacts)
      .innerJoin(contactHeader, contactHeaderOn(contacts))
      .where(listWhere(options, page))
      .orderBy(...(page?.order ?? [asc(contacts.entityId)]))
      .limit(pageSize(options.limit));
  }
  const {
    update: _update,
    updateChanged: _updateChanged,
    ...repository
  } = contactRepository(context);
  return {
    ...repository,
    update: updateContact,
    ...affiliationRepository(context),
    mutateContactDetail: (input: Parameters<typeof mutateContactDetail>[1]) =>
      mutateContactDetail(context, input),
    createContact: (input: ContactInput) =>
      context.transaction(async (ctx) => {
        const row = await contactRepository(ctx).create(input);
        // The contact was just created in this transaction, so its access needs no second read.
        await recordContactActivity(
          ctx,
          { entityId: row.entityId, entityType: "contact", accessEntityId: row.entityId },
          { action: "created" },
        );
        return row;
      }),
    updateContact,
    /** Every field of each contact, for export and agent tools. */
    listContacts: (options?: RecordListOptions) => listPage(projection.full, options),
    /** Load primary company names only for the bounded contact page. */
    async contactListPage(options?: RecordListOptions) {
      const page = await listPage(projection.picker, options);
      if (options?.sort !== "name") {
        const unchanged: ((typeof page)[number] & {
          contact: { primaryCompanyName?: string | null };
        })[] = page;
        return unchanged;
      }
      const affiliations = page.length
        ? await db
            .select({
              contactEntityId: contactAffiliations.contactEntityId,
              name: companyHeader.title,
            })
            .from(contactAffiliations)
            .innerJoin(
              companies,
              and(
                eq(companies.organizationId, contactAffiliations.organizationId),
                eq(companies.entityId, contactAffiliations.companyEntityId),
              ),
            )
            .innerJoin(companyHeader, companyHeaderOn(companies))
            .where(
              and(
                eq(contactAffiliations.organizationId, org),
                inArray(
                  contactAffiliations.contactEntityId,
                  page.map(({ contact }) => contact.entityId),
                ),
                eq(contactAffiliations.isPrimary, true),
                context.readable(companies.entityId, "view", "company"),
                archiveFilter(companyHeader, "active"),
              ),
            )
        : [];
      const names = new Map(affiliations.map((row) => [row.contactEntityId, row.name]));
      return page.map((row) => ({
        ...row,
        contact: {
          ...row.contact,
          primaryCompanyName: names.get(row.contact.entityId) ?? null,
        },
      }));
    },
    async getContact(id: string) {
      const [row] = await db
        .select({
          profile: projection.full,
          level: sql<PermissionLevel>`${context.accessLevel(contacts.entityId)}`,
          archivedAt: contactHeader.archivedAt,
        })
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn(contacts))
        .where(
          and(
            eq(contacts.organizationId, org),
            eq(contacts.entityId, id),
            context.readable(contacts.entityId, "view", "contact"),
          ),
        );
      if (!row) throw new AccessDeniedError();
      const rows = contactDetailRows(context, id);
      const [identifiers, addresses, urls, affiliations] = await Promise.all([
        rows.identifiers(),
        rows.addresses(),
        rows.urls(),
        db
          .select({ affiliation: contactAffiliations, company: companyProjection.full })
          .from(contactAffiliations)
          .innerJoin(
            companies,
            and(
              eq(companies.organizationId, contactAffiliations.organizationId),
              eq(companies.entityId, contactAffiliations.companyEntityId),
            ),
          )
          .innerJoin(companyHeader, companyHeaderOn(companies))
          .where(
            and(
              eq(contactAffiliations.organizationId, org),
              eq(contactAffiliations.contactEntityId, id),
              context.readable(companies.entityId, "view", "company"),
            ),
          ),
      ]);
      return {
        profile: row.profile,
        identifiers,
        addresses,
        urls,
        affiliations,
        archivedAt: row.archivedAt,
        level: row.level,
      };
    },
    archive(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.authorize(id, "archive", { type: "contact" });
        const written = await setArchived(ctx, access, archived);
        if (written)
          await recordContactActivity(ctx, access.entity, {
            action: archived ? "archived" : "restored",
          });
        return { entityId: id };
      });
    },
  };
}
