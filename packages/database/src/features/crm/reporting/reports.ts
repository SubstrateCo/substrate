import { crmReportDeals } from "@substrate/contracts/crm/report-input";

import { requireAppEnabled } from "../../../core/apps/access";
import { parseInput } from "../../../core/contacts/inputs";
import { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { dealHeader, dealHeaderOn, dealRecord } from "../record";
import { crmDeals } from "../schema";
import { reportQuery, type ReportFilters } from "./report-queries";
import { and, asc, eq, gt, gte, lt, sql } from "drizzle-orm";
import type { z } from "zod";

export async function report(
  context: RepositoryContext,
  from: Date,
  to: Date,
  options: ReportFilters = {},
) {
  return context.db.transaction(
    (tx) => reportRows(new RepositoryContext(tx, context.scope), from, to, options),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

async function reportRows(
  context: RepositoryContext,
  from: Date,
  to: Date,
  options: ReportFilters,
) {
  await requireAppEnabled(context, "crm");
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || from >= to)
    throw new ValidationError("Choose a valid half-open close period.");
  const { db } = context;
  const query = reportQuery(context, options);
  const projected = reportQuery(context, { ...options, asOf: query.asOf }, true);
  const { common } = query;
  const totals = {
    count: sql<number>`count(*)::int`,
    knownAmount: sql<string | null>`sum(${crmDeals.amount})::text`,
    missingAmountCount: sql<number>`count(*) filter (where ${crmDeals.amount} is null)::int`,
  };
  const open = await db
    .select({
      stageId: crmDeals.stageId,
      ownerActorEntityId: dealRecord.ownerActorEntityId,
      currency: crmDeals.currency,
      ...totals,
    })
    .from(crmDeals)
    .innerJoin(dealHeader, dealHeaderOn)
    .where(and(common, eq(crmDeals.outcome, "open")))
    .groupBy(crmDeals.stageId, dealHeader.responsibleActorEntityId, crmDeals.currency);
  const closed = await db
    .select({ outcome: crmDeals.outcome, currency: crmDeals.currency, ...totals })
    .from(crmDeals)
    .innerJoin(dealHeader, dealHeaderOn)
    .where(and(common, gte(crmDeals.closedAt, from), lt(crmDeals.closedAt, to)))
    .groupBy(crmDeals.outcome, crmDeals.currency);
  const won = closed
    .filter((row) => row.outcome === "won")
    .reduce((sum, row) => sum + row.count, 0);
  const lost = closed
    .filter((row) => row.outcome === "lost")
    .reduce((sum, row) => sum + row.count, 0);
  const deals = await db
    .select({
      entityId: crmDeals.entityId,
      title: dealHeader.title,
      stageId: crmDeals.stageId,
      outcome: crmDeals.outcome,
      amount: crmDeals.amount,
      currency: crmDeals.currency,
      closedAt: crmDeals.closedAt,
    })
    .from(crmDeals)
    .innerJoin(dealHeader, dealHeaderOn)
    .where(and(common, gte(crmDeals.closedAt, from), lt(crmDeals.closedAt, to)))
    .orderBy(asc(crmDeals.entityId))
    .limit(100);
  const metricRows = db
    .select({
      outcome: crmDeals.outcome,
      createdAt: dealHeader.createdAt,
      nextActionDueDate: query.nextActionDueDate.as("next_action_due_date"),
      lastMeaningfulInteractionAt: query.lastMeaningfulInteractionAt.as(
        "last_meaningful_interaction_at",
      ),
    })
    .from(crmDeals)
    .innerJoin(dealHeader, dealHeaderOn)
    .where(common);
  const metrics = db.$with("report_metrics").as(metricRows);
  const exceptionQuery = db
    .select({
      overdue: sql<number>`count(*) filter (where ${projected.cohorts.overdue})::int`.as("overdue"),
      dueToday: sql<number>`count(*) filter (where ${projected.cohorts.due_today})::int`.as(
        "dueToday",
      ),
      noNextAction:
        sql<number>`count(*) filter (where ${projected.cohorts.no_next_action})::int`.as(
          "noNextAction",
        ),
      stale: sql<number>`count(*) filter (where ${projected.cohorts.stale})::int`.as("stale"),
    })
    .from(metrics);
  const [exceptions] = await db.execute<{
    overdue: number;
    dueToday: number;
    noNextAction: number;
    stale: number;
  }>(sql`with "report_metrics" as materialized (${metricRows}) ${exceptionQuery}`);
  return {
    open,
    closed,
    won,
    lost,
    winRate: won + lost ? won / (won + lost) : null,
    from: from.toISOString(),
    to: to.toISOString(),
    dateBasis: "current outcome and latest actual close; [from,to)" as const,
    scope: "readable unarchived deals" as const,
    generatedAt: new Date().toISOString(),
    closedDeals: deals,
    closedDealsTruncated: won + lost > deals.length,
    exceptions: exceptions!,
    asOf: query.asOf,
    timezone: "UTC" as const,
    staleDays: query.staleDays,
    filters: query.filters,
    exceptionScope:
      "readable linked open tasks and readable meaningful interactions explicitly linked to the deal; unscheduled tasks do not count as a scheduled next action; stale falls back to deal creation when no readable explicitly linked touch exists" as const,
  };
}

type DrilldownInput = Omit<z.input<typeof crmReportDeals>, "organizationId">;
export async function reportDeals(context: RepositoryContext, input: DrilldownInput) {
  await requireAppEnabled(context, "crm");
  const value = parseInput(crmReportDeals, {
    ...input,
    organizationId: context.scope.organizationId,
  });
  if (
    value.cohort === "closed" &&
    (!value.from || !value.to || new Date(value.from) >= new Date(value.to))
  )
    throw new ValidationError("Choose a valid close period.");
  return context.db.transaction(
    async (tx) => {
      const ctx = new RepositoryContext(tx, context.scope);
      const query = reportQuery(ctx, value);
      // These cohorts do not filter on task/interaction metrics. Enrich only the page.
      if (value.cohort === "open" || value.cohort === "closed") {
        const where = and(
          query.common,
          value.cohort === "open"
            ? query.cohorts.open
            : and(
                gte(crmDeals.closedAt, new Date(value.from!)),
                lt(crmDeals.closedAt, new Date(value.to!)),
              ),
        );
        const [total] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(crmDeals)
          .innerJoin(dealHeader, dealHeaderOn)
          .where(where);
        const rows = await tx
          .select({
            entityId: crmDeals.entityId,
            title: dealHeader.title,
            stageId: crmDeals.stageId,
            ownerActorEntityId: dealRecord.ownerActorEntityId,
            outcome: crmDeals.outcome,
            amount: crmDeals.amount,
            currency: crmDeals.currency,
            closedAt: crmDeals.closedAt,
            nextActionDueDate: query.nextActionDueDate,
            lastMeaningfulInteractionAt: query.lastMeaningfulInteractionAt,
          })
          .from(crmDeals)
          .innerJoin(dealHeader, dealHeaderOn)
          .where(
            and(
              where,
              value.afterEntityId ? gt(crmDeals.entityId, value.afterEntityId) : undefined,
            ),
          )
          .orderBy(asc(crmDeals.entityId))
          .limit(value.limit + 1);
        const items = rows.slice(0, value.limit).map((row) => ({
          ...row,
          lastMeaningfulInteractionAt: row.lastMeaningfulInteractionAt
            ? new Date(row.lastMeaningfulInteractionAt).toISOString()
            : null,
        }));
        return {
          items,
          totalCount: total!.count,
          nextAfterEntityId: rows.length > value.limit ? items.at(-1)!.entityId : null,
          cohort: value.cohort,
          asOf: query.asOf,
          timezone: "UTC" as const,
          staleDays: query.staleDays,
          filters: query.filters,
        };
      }
      const projected = reportQuery(ctx, { ...value, asOf: query.asOf }, true);
      const metricRows = tx
        .select({
          entityId: crmDeals.entityId,
          title: dealHeader.title,
          stageId: crmDeals.stageId,
          ownerActorEntityId: dealRecord.ownerActorEntityId.as("owner_actor_entity_id"),
          outcome: crmDeals.outcome,
          amount: crmDeals.amount,
          currency: crmDeals.currency,
          closedAt: crmDeals.closedAt,
          createdAt: dealHeader.createdAt,
          nextActionDueDate: query.nextActionDueDate.as("next_action_due_date"),
          lastMeaningfulInteractionAt: query.lastMeaningfulInteractionAt.as(
            "last_meaningful_interaction_at",
          ),
        })
        .from(crmDeals)
        .innerJoin(dealHeader, dealHeaderOn)
        .where(query.common);
      const metrics = tx.$with("report_metrics").as(metricRows);
      const cohort = projected.cohorts[value.cohort];
      const candidateRows = tx.select().from(metrics).where(cohort);
      const candidates = tx.$with("report_candidates").as(candidateRows);
      const pageQuery = tx
        .select({
          entityId: candidates.entityId,
          title: candidates.title,
          stageId: candidates.stageId,
          ownerActorEntityId: candidates.ownerActorEntityId,
          outcome: candidates.outcome,
          amount: candidates.amount,
          currency: candidates.currency,
          closedAt: candidates.closedAt,
          nextActionDueDate: candidates.nextActionDueDate,
          lastMeaningfulInteractionAt: candidates.lastMeaningfulInteractionAt,
        })
        .from(candidates)
        .where(value.afterEntityId ? gt(candidates.entityId, value.afterEntityId) : undefined)
        .orderBy(asc(candidates.entityId))
        .limit(value.limit + 1);
      const resultQuery = tx
        .select({
          count: sql<number>`(select count(*)::int from ${candidates})`.as("count"),
          rows: sql<typeof pageQuery._.result>`coalesce((select json_agg(json_build_object(
          'entityId', page.entity_id, 'title', page.title, 'stageId', page.stage_id,
          'ownerActorEntityId', page.owner_actor_entity_id, 'outcome', page.outcome,
          'amount', page.amount::text, 'currency', page.currency, 'closedAt', page.closed_at,
          'nextActionDueDate', page.next_action_due_date,
          'lastMeaningfulInteractionAt', page.last_meaningful_interaction_at
        )) from (${pageQuery}) page), '[]'::json)`.as("rows"),
        })
        .from(sql`(select 1) report_total`);
      const [result] = await tx.execute<{ count: number; rows: typeof pageQuery._.result }>(
        sql`with "report_metrics" as materialized (${metricRows}),
          "report_candidates" as materialized (${candidateRows}) ${resultQuery}`,
      );
      const rows = result!.rows;
      const items = rows.slice(0, value.limit).map((row) => ({
        ...row,
        closedAt: row.closedAt ? new Date(row.closedAt) : null,
        lastMeaningfulInteractionAt: row.lastMeaningfulInteractionAt
          ? new Date(row.lastMeaningfulInteractionAt).toISOString()
          : null,
      }));
      return {
        items,
        totalCount: result!.count,
        nextAfterEntityId: rows.length > value.limit ? items.at(-1)!.entityId : null,
        cohort: value.cohort,
        asOf: query.asOf,
        timezone: "UTC" as const,
        staleDays: query.staleDays,
        filters: query.filters,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
