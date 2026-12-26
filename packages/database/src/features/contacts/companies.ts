import { companyFields } from "@substrate/contracts/contacts/input";
import { recordHint } from "@substrate/contracts/realtime";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { companyObject, companyProjections, contactProjections } from "../../core/contacts/objects";
import {
  companyHeader,
  companyHeaderOn,
  contactHeader,
  contactHeaderOn,
  type CompanyRow,
} from "../../core/contacts/record";
import { workspaceContacts } from "../../core/contacts/workspace";
import { archiveFilter, setArchived } from "../../core/entities/archive";
import { prepareObjectPatch, readObjectValues } from "../../core/objects";
import { fieldActive, requireActiveFields } from "../../core/objects/availability";
import { objectChanges } from "../../core/objects/events";
import { pageSize, type RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { containsText } from "../../core/search/matching";
import { parseInput } from "../../core/validation";
import { ConflictError } from "../../errors";
import { recordContactActivity } from "./activity";
import { companyPageWhere, readAuthorizedCompany } from "./company-queries";
import { namePage } from "./name-page";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";
import { z } from "zod";

type CompanyInput = z.input<typeof companyFields>;
/** A page of a contact or company list: cursor, size, name search and archive state. */
export type RecordListOptions = {
  limit?: number;
  afterEntityId?: string;
  search?: string;
  archived?: RecordArchiveState;
  sort?: "name";
};

export function companiesRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  const { companies, contacts, contactAffiliations } = workspaceContacts(org);
  const definition = companyObject(org);
  const projection = companyProjections(org);
  const contactProjection = contactProjections(org);
  const target = (id: string) => and(eq(companies.organizationId, org), eq(companies.entityId, id));
  function listPage<T extends PgSelect>(query: T, options: RecordListOptions = {}) {
    const page =
      options.sort === "name"
        ? namePage(
            context,
            "company",
            companyHeader.title,
            companies.entityId,
            options.afterEntityId,
          )
        : undefined;
    const where = companyPageWhere(context, page ? undefined : options.afterEntityId, [
      page?.after,
      archiveFilter(companyHeader, options.archived),
      options.search
        ? or(
            containsText(companyHeader.title, options.search),
            options.sort === "name"
              ? and(
                  fieldActive(org, "company", "domain"),
                  containsText(companies.domain, options.search),
                )
              : undefined,
          )
        : undefined,
    ]);
    return query
      .innerJoin(companyHeader, companyHeaderOn(companies))
      .where(where)
      .orderBy(...(page?.order ?? [asc(companies.entityId)]))
      .limit(pageSize(options.limit));
  }
  return {
    /** Every field of each company, for export and agent tools. */
    async listCompanies(options: RecordListOptions = {}) {
      return listPage(db.select(projection.full).from(companies).$dynamic(), options);
    },
    /** The fields the company lists and pickers show. */
    async companyListPage(options: RecordListOptions = {}) {
      return listPage(db.select(projection.picker).from(companies).$dynamic(), options);
    },
    async createCompany(input: CompanyInput & { requestId?: string }): Promise<CompanyRow> {
      // Capture explicit clears before parsing fills in defaults for omitted fields.
      const supplied = { website: input.website, domain: input.domain, summary: input.summary };
      const value = parseInput(companyFields, input);
      if (input.requestId !== undefined) parseInput(z.uuid(), input.requestId);
      return context.transaction(async (ctx) => {
        const fingerprint = requestFingerprint(value);
        const previous = input.requestId
          ? await previousRequest(ctx, "company", input.requestId, fingerprint)
          : null;
        if (previous) {
          const access = await ctx.requireAccess(previous, "view", { type: "company" });
          await requireActiveFields(ctx, "company", supplied);
          ctx.effects.hint(recordHint(org, access.entity, ["detail", "activity", "related"]));
          return readAuthorizedCompany(ctx, access);
        }
        const { name, ...fields } = value;
        const entity = await ctx.createEntity("company", { title: name });
        const [inserted] = await ctx.db
          .insert(companies)
          .values({
            ...fields,
            entityType: "company",
            entityId: entity.entityId,
            organizationId: org,
          })
          .returning({
            entityId: companies.entityId,
            organizationId: companies.organizationId,
            entityType: companies.entityType,
            website: companies.website,
            domain: companies.domain,
            summary: companies.summary,
            writable:
              and(
                ...Object.entries(supplied).map(([id, field]) =>
                  field === undefined ? undefined : fieldActive(org, "company", id),
                ),
              ) ?? sql`true`,
          });
        const { writable, ...row } = inserted!;
        if (!writable) throw new ConflictError("A company field was retired. Reload the record.");
        await recordContactActivity(ctx, entity, { action: "created" });
        if (input.requestId) await recordRequest(ctx, "company", input.requestId, entity.entityId);
        return { ...row, name, archivedAt: null };
      });
    },
    async updateCompany(id: string, input: Partial<CompanyInput>): Promise<CompanyRow> {
      // Keep omission distinct from create defaults; the shared field codecs validate each value.
      const value = {
        name: input.name,
        website: input.website,
        domain: input.domain,
        summary: input.summary,
      };
      return context.transaction(async (ctx) => {
        const access = await ctx.authorize(id, "edit", { type: "company" });
        await requireActiveFields(ctx, "company", value);
        const previous = await readAuthorizedCompany(ctx, access);
        const before = readObjectValues(definition, previous);
        const plan = prepareObjectPatch(definition, before, value);
        // SAFETY: This definition contains exactly the native company input fields.
        const changedFields = plan.changes.map((change) => change.fieldId as keyof typeof value);
        if (!changedFields.length) {
          return previous;
        }
        const header = plan.partitions.get("header");
        const fields = plan.partitions.get("domain");
        await ctx.updateHeader(id, header ? { title: plan.after.name } : {}, []);
        if (fields) {
          // SAFETY: Only normalized, code-bound company columns enter the domain partition.
          const patch = fields as Partial<typeof companies.$inferInsert>;
          const [updated] = await ctx.db
            .update(companies)
            .set(patch)
            .where(
              and(target(id), ...Object.keys(fields).map((id) => fieldActive(org, "company", id))),
            )
            .returning({ entityId: companies.entityId });
          if (!updated)
            throw new ConflictError("Company fields changed. Reload the record and try again.");
        }
        await recordContactActivity(ctx, access.entity, {
          action: "updated",
          changedFields,
          objectChanges: objectChanges(definition, before, plan.normalized),
        });
        return { ...previous, ...plan.normalized };
      });
    },
    async getCompany(id: string) {
      const access = await context.requireAccess(id, "view", { type: "company" });
      const [company, people] = await Promise.all([
        readAuthorizedCompany(context, access),
        db
          .select({ contact: contactProjection.full, affiliation: contactAffiliations })
          .from(contactAffiliations)
          .innerJoin(
            contacts,
            and(
              eq(contacts.organizationId, contactAffiliations.organizationId),
              eq(contacts.entityId, contactAffiliations.contactEntityId),
            ),
          )
          .innerJoin(contactHeader, contactHeaderOn(contacts))
          .where(
            and(
              eq(contactAffiliations.organizationId, org),
              eq(contactAffiliations.companyEntityId, id),
              context.readable(contacts.entityId, "view", "contact"),
            ),
          )
          .orderBy(asc(contacts.entityId)),
      ]);
      return { company, level: access.level, contacts: people };
    },
    archiveCompany(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.authorize(id, "archive", { type: "company" });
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
