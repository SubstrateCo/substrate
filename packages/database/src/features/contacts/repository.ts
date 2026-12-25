import { archiveLevels } from "@substrate/contracts/access/capabilities";
import { recordHint } from "@substrate/contracts/realtime";

import { contactDetailRows } from "../../core/contacts/details/profile";
import { contactProfileInput, parseInput, type ContactInput } from "../../core/contacts/inputs";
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
import { AccessDeniedError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { affiliationRepository } from "./affiliations";
import type { RecordListOptions } from "./companies";
import { mutateContactDetail } from "./contact-detail-actions";
import { and, asc, eq, gt, sql } from "drizzle-orm";

export function contactApplicationRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  const { companies, contacts, contactAffiliations } = workspaceContacts(org);
  const definition = contactObject(org);
  const projection = contactProjections(org);
  const companyProjection = companyProjections(org);
  /** The readable contacts of a list page, after the cursor. Order by ID and limit the page. */
  function listWhere(options: RecordListOptions) {
    const afterEntityId = entityCursor(options.afterEntityId);
    return and(
      eq(contacts.organizationId, org),
      context.readable(contacts.entityId, "view", "contact"),
      afterEntityId ? gt(contacts.entityId, afterEntityId) : undefined,
      options.search ? containsText(contactHeader.title, options.search) : undefined,
      archiveFilter(contactHeader, options.archived),
    );
  }
  function changed(ctx: RepositoryContext, id: string) {
    ctx.effects.hint(
      recordHint(org, { entityId: id, entityType: "contact" }, ["detail", "activity", "related"]),
    );
  }
  function updateContact(id: string, input: Partial<ContactInput>) {
    const value = parseInput(contactProfileInput.partial(), input);
    return context.transaction(async (ctx) => {
      const repo = contactRepository(ctx, await ctx.requireAccess(id, "edit", { type: "contact" }));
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
      changed(ctx, id);
      await recordActivity(ctx, {
        entityId: id,
        action: "updated",
        changedFields,
        objectChanges: objectChanges(definition, before, plan.normalized),
      });
      return row;
    });
  }
  const native = contactRepository(context);
  // SAFETY: Filtering removes exactly the two native writers; all other keys and values stay intact.
  const repository = Object.fromEntries(
    Object.entries(native).filter(([key]) => key !== "update" && key !== "updateChanged"),
  ) as Omit<typeof native, "update" | "updateChanged">;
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
        await recordActivity(
          ctx,
          { entityId: row.entityId, action: "created" },
          { entityId: row.entityId, entityType: "contact", accessEntityId: row.entityId },
        );
        changed(ctx, row.entityId);
        return row;
      }),
    updateContact,
    /** Every field of each contact, for export and agent tools. */
    listContacts: async (options: RecordListOptions = {}) =>
      db
        .select({ contact: projection.full, archivedAt: contactHeader.archivedAt })
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn(contacts))
        .where(listWhere(options))
        .orderBy(asc(contacts.entityId))
        .limit(pageSize(options.limit)),
    /** The fields the contact lists show: name, name parts and notes. */
    contactListPage: async (options: RecordListOptions = {}) =>
      db
        .select({
          contact: projection.picker,
          archivedAt: contactHeader.archivedAt,
        })
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn(contacts))
        .where(listWhere(options))
        .orderBy(asc(contacts.entityId))
        .limit(pageSize(options.limit)),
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
      const detail = { profile: row.profile, identifiers, addresses, urls };
      return {
        ...detail,
        affiliations,
        archivedAt: row.archivedAt ?? null,
        level: row.level,
      };
    },
    archive(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireAccess(id, archiveLevels.contact, { type: "contact" });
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
