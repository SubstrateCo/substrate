import { companies } from "../../../core/contacts/companies.schema";
import {
  companyHeader,
  companyHeaderOn,
  contactHeader,
  contactHeaderOn,
} from "../../../core/contacts/record";
import { contacts } from "../../../core/contacts/schema";
import { archivedRecordMessage } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { and, eq, inArray } from "drizzle-orm";

export async function requireDealRelations(
  ctx: RepositoryContext,
  input: { companyEntityId?: string | null; contactEntityIds: string[] },
  options: { active?: boolean } = {},
) {
  const ids = [...new Set(input.contactEntityIds)];
  if (!input.companyEntityId && !ids.length) return;
  if (input.companyEntityId) {
    const [company] = await ctx.db
      .select({ archivedAt: companyHeader.archivedAt })
      .from(companies)
      .innerJoin(companyHeader, companyHeaderOn)
      .where(
        and(
          eq(companies.organizationId, ctx.scope.organizationId),
          eq(companies.entityId, input.companyEntityId),
          ctx.readable(companies.entityId, "view", "company"),
        ),
      );
    if (!company) throw new AccessDeniedError();
    if (options.active !== false && company.archivedAt)
      throw new ValidationError(archivedRecordMessage);
  }
  if (!ids.length) return;
  const rows = await ctx.db
    .select({ id: contacts.entityId, archivedAt: contactHeader.archivedAt })
    .from(contacts)
    .innerJoin(contactHeader, contactHeaderOn)
    .where(
      and(
        eq(contacts.organizationId, ctx.scope.organizationId),
        inArray(contacts.entityId, ids),
        ctx.readable(contacts.entityId, "view", "contact"),
      ),
    );
  if (rows.length !== ids.length) throw new AccessDeniedError();
  if (options.active !== false && rows.some((row) => row.archivedAt))
    throw new ValidationError(archivedRecordMessage);
}
