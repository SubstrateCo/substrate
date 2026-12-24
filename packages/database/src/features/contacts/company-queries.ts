import { companyProjections } from "../../core/contacts/objects";
import { companyHeader, companyHeaderOn, type CompanyRow } from "../../core/contacts/record";
import { workspaceContacts } from "../../core/contacts/workspace";
import type { AuthorizedAccess, RepositoryContext } from "../../core/repository-context";
import { entityCursor } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { and, eq, gt, type SQL } from "drizzle-orm";

/** Scalar pages share scope, access and cursor rules, not their payload. */
export function companyPageWhere(
  ctx: RepositoryContext,
  afterEntityId?: string,
  conditions: (SQL | undefined)[] = [],
) {
  const after = entityCursor(afterEntityId);
  const { companies } = workspaceContacts(ctx.scope.organizationId);
  return and(
    eq(companies.organizationId, ctx.scope.organizationId),
    ctx.readable(companies.entityId, "view", "company"),
    after ? gt(companies.entityId, after) : undefined,
    ...conditions,
  );
}

/** Read current company scalars after authorization, without loading related records. */
export async function readAuthorizedCompany(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"view">,
): Promise<CompanyRow> {
  const { companies } = workspaceContacts(ctx.scope.organizationId);
  const [row] = await ctx.db
    .select(companyProjections(ctx.scope.organizationId).full)
    .from(companies)
    .innerJoin(companyHeader, companyHeaderOn(companies))
    .where(
      and(
        eq(companies.organizationId, ctx.scope.organizationId),
        eq(companies.entityId, access.entity.entityId),
      ),
    );
  if (!row || access.entity.entityType !== "company") throw new AccessDeniedError();
  return row;
}
