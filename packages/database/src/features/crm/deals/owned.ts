import { requireAppEnabled } from "../../../core/apps/access";
import { companies } from "../../../core/contacts/companies.schema";
import { companyHeader, companyHeaderOn } from "../../../core/contacts/record";
import type { RepositoryContext } from "../../../core/repository-context";
import { crmDeals, crmStages } from "../schema";
import { dealHeader, dealHeaderOn } from "./record";
import { and, asc, eq, isNull } from "drizzle-orm";

const limit = 100;

/**
 * The viewer's open deals, soonest expected close first and undated last. A company the viewer
 * cannot read shows no name.
 */
export async function ownedDeals(ctx: RepositoryContext) {
  await requireAppEnabled(ctx, "crm");
  const rows = await ctx.db
    .select({
      entityId: crmDeals.entityId,
      title: dealHeader.title,
      stageName: crmStages.name,
      amount: crmDeals.amount,
      currency: crmDeals.currency,
      expectedCloseDate: crmDeals.expectedCloseDate,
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
    .where(
      and(
        eq(crmDeals.organizationId, ctx.scope.organizationId),
        eq(dealHeader.responsibleActorEntityId, ctx.scope.actorEntityId),
        eq(crmDeals.outcome, "open"),
        isNull(dealHeader.archivedAt),
        isNull(dealHeader.deletedAt),
        ctx.readable(crmDeals.entityId),
      ),
    )
    .orderBy(asc(crmDeals.expectedCloseDate), asc(crmDeals.entityId))
    .limit(limit + 1);
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}
