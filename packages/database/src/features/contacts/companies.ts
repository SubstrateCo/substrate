import { companyFields } from "@substrate/contracts/contacts/input";
import type { RecordArchiveFilter } from "@substrate/contracts/crm/input";
import { recordHint } from "@substrate/contracts/realtime";

import { companies, contactAffiliations } from "../../core/contacts/companies.schema";
import { parseInput } from "../../core/contacts/inputs";
import {
  companyHeader,
  companyHeaderOn,
  companyRecord,
  contactHeader,
  contactHeaderOn,
  contactRecord,
  type CompanyRow,
} from "../../core/contacts/record";
import { contacts } from "../../core/contacts/schema";
import { archiveFilter, requireUnarchived, setArchived } from "../../core/entities/archive";
import { appEnabledCondition } from "../../core/permissions/app-visibility";
import { entityCursor, pageSize, type RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { dealHeader, dealHeaderOn, dealRecord } from "../crm/record";
import { crmDeals } from "../crm/schema";
import { and, asc, eq, gt, ilike } from "drizzle-orm";
import { z } from "zod";

type CompanyInput = z.input<typeof companyFields>;
export type CompanyListOptions = {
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
  const target = (id: string) => and(eq(companies.organizationId, org), eq(companies.entityId, id));
  function changed(ctx: RepositoryContext, id: string) {
    ctx.effects.hint(
      recordHint(org, { entityId: id, entityType: "company" }, ["detail", "activity", "related"]),
    );
  }
  async function read(ctx: RepositoryContext, id: string) {
    const [row] = await ctx.db
      .select(companyRecord)
      .from(companies)
      .innerJoin(companyHeader, companyHeaderOn)
      .where(target(id));
    if (!row) throw new AccessDeniedError();
    return row;
  }
  return {
    async listCompanies(options: CompanyListOptions = {}) {
      const afterEntityId = entityCursor(options.afterEntityId);
      return db
        .select(companyRecord)
        .from(companies)
        .innerJoin(companyHeader, companyHeaderOn)
        .where(
          and(
            eq(companies.organizationId, org),
            context.readable(companies.entityId, "view", "company"),
            afterEntityId ? gt(companies.entityId, afterEntityId) : undefined,
            archiveFilter(companyHeader, options.archived),
            options.search
              ? ilike(companyHeader.title, `%${options.search.replace(/[\\%_]/g, "\\$&")}%`)
              : undefined,
          ),
        )
        .orderBy(asc(companies.entityId))
        .limit(pageSize(options.limit));
    },
    async createCompany(input: CompanyInput & { requestId?: string }): Promise<CompanyRow> {
      const value = parseInput(companyFields, input);
      if (input.requestId !== undefined) parseInput(z.uuid(), input.requestId);
      return context.transaction(async (ctx) => {
        const fingerprint = requestFingerprint(value);
        const previous = input.requestId
          ? await previousRequest(ctx, "company", input.requestId, fingerprint)
          : null;
        if (previous) {
          await ctx.requireAccess(previous, "view", { type: "company" });
          changed(ctx, previous);
          return read(ctx, previous);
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
          .returning();
        changed(ctx, entity.entityId);
        await recordActivity(ctx, { entityId: entity.entityId, action: "created" });
        if (input.requestId) await recordRequest(ctx, "company", input.requestId, entity.entityId);
        return { ...row!, name, archivedAt: null };
      });
    },
    async updateCompany(id: string, input: CompanyInput): Promise<CompanyRow> {
      const value = parseInput(companyFields, input);
      return context.transaction(async (ctx) => {
        const access = await ctx.requireAccess(id, "edit", { type: "company" });
        requireUnarchived(access.entity, "Restore the company first.");
        const previous = await read(ctx, id);
        const changedFields = (["name", "website", "domain", "summary"] as const).filter(
          (key) => previous[key] !== value[key],
        );
        if (!changedFields.length) {
          return previous;
        }
        const { name, ...fields } = value;
        await ctx.updateHeader(id, { title: name });
        const [row] = await ctx.db.update(companies).set(fields).where(target(id)).returning();
        changed(ctx, id);
        if (changedFields.length)
          await recordActivity(ctx, { entityId: id, action: "updated", changedFields }, access);
        return { ...row!, name, archivedAt: null };
      });
    },
    async getCompany(id: string) {
      const access = await context.requireAccess(id, "view", { type: "company" });
      const company = await read(context, id);
      const people = await db
        .select({ contact: contactRecord, affiliation: contactAffiliations })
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
        .orderBy(asc(contacts.entityId));
      const deals = await db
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
        .limit(100);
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
