import { requireAppEnabled } from "../../../core/apps/access";
import { companies } from "../../../core/contacts/companies.schema";
import { companyHeader, companyHeaderOn } from "../../../core/contacts/record";
import { appEnabledCondition } from "../../../core/permissions/app-visibility";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { crmDeals, crmStages } from "../schema";
import { dealProjection } from "./object";
import { dealHeader, dealHeaderOn } from "./record";
import { and, asc, eq, isNull, lt, type SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

const limit = 100;

/** The viewer's open, readable deals. */
function owned(ctx: RepositoryContext) {
  return and(
    eq(crmDeals.organizationId, ctx.scope.organizationId),
    eq(dealHeader.responsibleActorEntityId, ctx.scope.actorEntityId),
    eq(crmDeals.outcome, "open"),
    isNull(dealHeader.archivedAt),
    readableJoinedEntity(ctx.scope, dealHeader, dealHeader, "view", ["deal"]),
  );
}

/**
 * The viewer's open deals expected to close before `today`, while the CRM app is on: Focus's
 * overdue deals.
 */
export function overdueDeals<T extends SelectedFields>(
  ctx: RepositoryContext,
  today: SQL,
  fields: T,
) {
  return ctx.db
    .select({ ...fields, entityId: crmDeals.entityId })
    .from(crmDeals)
    .innerJoin(dealHeader, dealHeaderOn)
    .where(
      and(
        owned(ctx),
        lt(crmDeals.expectedCloseDate, today),
        appEnabledCondition(ctx.scope.organizationId, "crm"),
      ),
    );
}

/**
 * The viewer's open deals, soonest expected close first and undated last. A company the viewer
 * cannot read shows no name.
 */
export async function ownedDeals(ctx: RepositoryContext) {
  await requireAppEnabled(ctx, "crm");
  const rows = await ctx.db
    .select({
      ...dealProjection(ctx.scope.organizationId, "owned"),
      stageName: crmStages.name,
      companyName: companyHeader.title,
    })
    .from(crmDeals)
    .innerJoin(dealHeader, dealHeaderOn)
    .innerJoin(
      crmStages,
      and(
        eq(crmStages.organizationId, crmDeals.organizationId),
        eq(crmStages.id, crmDeals.stageId),
      ),
    )
    .leftJoin(
      companies,
      and(
        eq(companies.organizationId, crmDeals.organizationId),
        eq(companies.entityId, crmDeals.companyEntityId),
        ctx.readable(companies.entityId, "view", "company"),
      ),
    )
    .leftJoin(companyHeader, companyHeaderOn)
    .where(owned(ctx))
    .orderBy(asc(crmDeals.expectedCloseDate), asc(crmDeals.entityId))
    .limit(limit + 1);
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}
