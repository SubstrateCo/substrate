import { crmReportFilters } from "@substrate/contracts/crm/report-input";

import { parseInput } from "../../../core/contacts/inputs";
import { contactInteractions } from "../../../core/contacts/interactions/interactions.schema";
import { entityLinks } from "../../../core/links/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { tasks } from "../../tasks/tasks.schema";
import { dealHeader } from "../deals/record";
import { crmDeals } from "../schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

export type ReportFilters = z.input<typeof crmReportFilters>;
/** `common` reads the deal header: join `dealHeader` in every query that uses it. */
export function reportQuery(
  context: RepositoryContext,
  input: ReportFilters = {},
  projected = false,
) {
  const value = parseInput(crmReportFilters, input);
  const asOf = value.asOf ?? new Date().toISOString();
  const today = asOf.slice(0, 10);
  const staleBefore = new Date(+new Date(asOf) - value.staleDays * 86400000).toISOString();
  const org = context.scope.organizationId;
  const nextActionDueDate = projected
    ? sql<string | null>`"report_metrics"."next_action_due_date"`
    : sql<string | null>`(select min(${tasks.dueDate})::text from ${tasks}
    where ${tasks.organizationId} = ${org} and ${tasks.status} not in ('completed','canceled')
      and ${context.readable(tasks.entityId)} and exists (
        select 1 from ${entityLinks} where ${entityLinks.organizationId} = ${org}
          -- A follow-up task is created_from the deal; other tasks are related to it.
          and ${entityLinks.relationType} in ('related_to', 'created_from') and (
            (${entityLinks.sourceEntityId} = ${crmDeals.entityId} and ${entityLinks.targetEntityId} = ${tasks.entityId}) or
            (${entityLinks.targetEntityId} = ${crmDeals.entityId} and ${entityLinks.sourceEntityId} = ${tasks.entityId}))))`;
  const lastMeaningfulInteraction = projected
    ? sql`"report_metrics"."last_meaningful_interaction_at"`
    : sql`(select max(${contactInteractions.occurredAt}) from ${contactInteractions}
    where ${contactInteractions.organizationId} = ${org}
      and ${contactInteractions.kind} in ('email','meeting','call','message')
      and ${contactInteractions.occurredAt} <= ${asOf}::timestamptz
      and ${context.readable(contactInteractions.entityId, "view", "contact_interaction")}
      and exists (select 1 from ${entityLinks} where ${entityLinks.organizationId} = ${org}
        and ${entityLinks.relationType} = 'related_to' and (
          (${entityLinks.sourceEntityId} = ${crmDeals.entityId} and ${entityLinks.targetEntityId} = ${contactInteractions.entityId}) or
          (${entityLinks.targetEntityId} = ${crmDeals.entityId} and ${entityLinks.sourceEntityId} = ${contactInteractions.entityId}))))`;
  const freshness = sql`coalesce(${lastMeaningfulInteraction}::timestamptz, ${projected ? sql`"report_metrics"."created_at"` : dealHeader.createdAt})`;
  const open = projected ? sql`"report_metrics"."outcome" = 'open'` : eq(crmDeals.outcome, "open");
  let currencyFilter;
  if (value.currency)
    currencyFilter =
      value.currency === "unknown"
        ? isNull(crmDeals.currency)
        : eq(crmDeals.currency, value.currency);
  const common = and(
    eq(crmDeals.organizationId, org),
    isNull(dealHeader.archivedAt),
    context.readable(crmDeals.entityId),
    value.stageId ? eq(crmDeals.stageId, value.stageId) : undefined,
    value.ownerActorEntityId
      ? eq(dealHeader.responsibleActorEntityId, value.ownerActorEntityId)
      : undefined,
    value.outcome ? eq(crmDeals.outcome, value.outcome) : undefined,
    currencyFilter,
  );
  return {
    common,
    asOf,
    today,
    staleDays: value.staleDays,
    filters: value,
    nextActionDueDate,
    lastMeaningfulInteractionAt: sql<string | null>`${lastMeaningfulInteraction}::text`,
    cohorts: {
      open,
      overdue: and(open, sql`${nextActionDueDate} < ${today}`),
      due_today: and(open, sql`${nextActionDueDate} = ${today}`),
      no_next_action: and(open, sql`${nextActionDueDate} is null`),
      stale: and(open, sql`${freshness} < ${staleBefore}::timestamptz`),
    },
  };
}
