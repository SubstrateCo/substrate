import { companyFields } from "@substrate/contracts/contacts/input";
import type { RecordArchiveFilter } from "@substrate/contracts/crm/input";
import { recordHint } from "@substrate/contracts/realtime";

import { companies, contactAffiliations } from "../../core/contacts/companies.schema";
import { parseInput } from "../../core/contacts/inputs";
import { companyObject, companyProjections, contactProjections } from "../../core/contacts/objects";
import {
  companyHeader,
  companyHeaderOn,
  contactHeader,
  contactHeaderOn,
  type CompanyRow,
} from "../../core/contacts/record";
import { contacts } from "../../core/contacts/schema";
import { archiveFilter, requireUnarchived, setArchived } from "../../core/entities/archive";
import { normalizeObjectPatch, prepareObjectPatch, readObjectValues } from "../../core/objects";
import { objectChanges } from "../../core/objects/events";
import { appEnabledCondition } from "../../core/permissions/app-visibility";
import { pageSize, type RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { containsText } from "../../core/search/matching";
import { recordActivity } from "../activity/activity";
import { dealHeader, dealHeaderOn, dealRecord } from "../crm/deals/record";
import { crmDeals } from "../crm/schema";
import { companyPageWhere, readAuthorizedCompany } from "./company-queries";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

type CompanyInput = z.input<typeof companyFields>;
/** A page of a contact or company list: cursor, size, name search and archive state. */
export type RecordListOptions = {
  limit?: number;
  afterEntityId?: string;
  search?: string;
  archived?: RecordArchiveFilter;
};

/**
 * Companies are core records shared with every member, like contacts. A company's deals belong to
 * the CRM app, so a company shows them only while the app is enabled.
 */
export function companiesRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  const definition = companyObject(org);
  const projection = companyProjections(org);
  const contactProjection = contactProjections(org);
  const target = (id: string) => and(eq(companies.organizationId, org), eq(companies.entityId, id));
  function changed(ctx: RepositoryContext, id: string) {
    ctx.effects.hint(
      recordHint(org, { entityId: id, entityType: "company" }, ["detail", "activity", "related"]),
    );
  }
  function listWhere(options: RecordListOptions) {
    return companyPageWhere(context, options.afterEntityId, [
      archiveFilter(companyHeader, options.archived),
      options.search ? containsText(companyHeader.title, options.search) : undefined,
    ]);
  }
  return {
    /** Every field of each company, for export and agent tools. */
    async listCompanies(options: RecordListOptions = {}) {
      return db
        .select(projection.full)
        .from(companies)
        .innerJoin(companyHeader, companyHeaderOn)
        .where(listWhere(options))
        .orderBy(asc(companies.entityId))
        .limit(pageSize(options.limit));
    },
    /** The fields the company lists and pickers show. */
    async companyListPage(options: RecordListOptions = {}) {
      return db
        .select(projection.picker)
        .from(companies)
        .innerJoin(companyHeader, companyHeaderOn)
        .where(listWhere(options))
        .orderBy(asc(companies.entityId))
        .limit(pageSize(options.limit));
    },
    async createCompany(input: CompanyInput & { requestId?: string }): Promise<CompanyRow> {
      const parsed = parseInput(companyFields, input);
      const value = { ...parsed, ...normalizeObjectPatch(definition, parsed) };
      if (input.requestId !== undefined) parseInput(z.uuid(), input.requestId);
      return context.transaction(async (ctx) => {
        const fingerprint = requestFingerprint(value);
        const previous = input.requestId
          ? await previousRequest(ctx, "company", input.requestId, fingerprint)
          : null;
        if (previous) {
          const access = await ctx.requireAccess(previous, "view", { type: "company" });
          changed(ctx, previous);
          return readAuthorizedCompany(ctx, access);
        }
        const { name, ...fields } = value;
        const entity = await ctx.createEntity("company", { title: name });
        const [row] = await ctx.db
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
          });
        changed(ctx, entity.entityId);
        await recordActivity(ctx, { entityId: entity.entityId, action: "created" }, entity);
        if (input.requestId) await recordRequest(ctx, "company", input.requestId, entity.entityId);
        return { ...row!, name, archivedAt: null };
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
        const access = await ctx.requireAccess(id, "edit", { type: "company" });
        requireUnarchived(access.entity, "Restore the company first.");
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
        if (header) await ctx.updateHeader(id, { title: plan.after.name });
        else await ctx.touch(id);
        if (fields) {
          // SAFETY: Only normalized, code-bound company columns enter the domain partition.
          await ctx.db
            .update(companies)
            .set(fields as Partial<typeof companies.$inferInsert>)
            .where(target(id));
        }
        changed(ctx, id);
        await recordActivity(
          ctx,
          {
            entityId: id,
            action: "updated",
            changedFields,
            objectChanges: objectChanges(definition, before, plan.normalized),
          },
          access,
        );
        return { ...previous, ...plan.normalized };
      });
    },
    async getCompany(id: string) {
      const access = await context.requireAccess(id, "view", { type: "company" });
      const [company, people, deals] = await Promise.all([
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
          .innerJoin(contactHeader, contactHeaderOn)
          .where(
            and(
              eq(contactAffiliations.organizationId, org),
              eq(contactAffiliations.companyEntityId, id),
              context.readable(contacts.entityId, "view", "contact"),
            ),
          )
          .orderBy(asc(contacts.entityId)),
        db
          .select(dealRecord)
          .from(crmDeals)
          .innerJoin(dealHeader, dealHeaderOn)
          .where(
            and(
              eq(crmDeals.organizationId, org),
              eq(crmDeals.companyEntityId, id),
              context.readable(crmDeals.entityId),
              appEnabledCondition(org, "crm"),
            ),
          )
          .orderBy(asc(crmDeals.entityId))
          .limit(100),
      ]);
      return { company, level: access.level, contacts: people, deals };
    },
    archiveCompany(id: string, archived: boolean) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireAccess(id, "edit", { type: "company" });
        const written = await setArchived(ctx, access, archived);
        if (written) {
          changed(ctx, id);
          await recordActivity(ctx, { entityId: id, action: archived ? "archived" : "restored" });
        }
        return { entityId: id };
      });
    },
  };
}
