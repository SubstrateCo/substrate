import { crmReportFilters } from "@substrate/contracts/crm/report-input";

import { parseInput } from "../../../core/contacts/inputs";
import { contactInteractions } from "../../../core/contacts/interactions/interactions.schema";
import { entities } from "../../../core/entities/schema";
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
    : sql<string | null>`(select min(${tasks.dueDate})::text from (
        select ${entityLinks.targetEntityId} as task_id from ${entityLinks}
        where ${entityLinks.organizationId} = ${org}
          and ${entityLinks.relationType} in ('related_to', 'created_from')
          and ${entityLinks.sourceEntityId} = ${crmDeals.entityId}
        union all
        select ${entityLinks.sourceEntityId} as task_id from ${entityLinks}
        where ${entityLinks.organizationId} = ${org}
          and ${entityLinks.relationType} in ('related_to', 'created_from')
          and ${entityLinks.targetEntityId} = ${crmDeals.entityId}
      ) linked
      join ${tasks} on ${tasks.organizationId} = ${org} and ${tasks.entityId} = linked.task_id
      join ${entities} task_header on task_header.organization_id = ${org}
        and task_header.entity_id = ${tasks.entityId}
        and task_header.deleted_at is null and task_header.archived_at is null
      join ${entities} project_header on project_header.organization_id = ${org}
        and project_header.entity_id = task_header.access_entity_id
        and project_header.deleted_at is null and project_header.archived_at is null
      where ${tasks.status} not in ('completed','canceled')
        and ${context.readable(tasks.entityId, "view", "task")})`;
  const lastMeaningfulInteraction = projected
    ? sql`"report_metrics"."last_meaningful_interaction_at"`
    : sql`(select max(${contactInteractions.occurredAt}) from (
        select ${entityLinks.targetEntityId} as interaction_id from ${entityLinks}
        where ${entityLinks.organizationId} = ${org}
          and ${entityLinks.relationType} = 'related_to'
          and ${entityLinks.sourceEntityId} = ${crmDeals.entityId}
        union all
        select ${entityLinks.sourceEntityId} as interaction_id from ${entityLinks}
        where ${entityLinks.organizationId} = ${org}
          and ${entityLinks.relationType} = 'related_to'
          and ${entityLinks.targetEntityId} = ${crmDeals.entityId}
      ) linked
      join ${contactInteractions} on ${contactInteractions.organizationId} = ${org}
        and ${contactInteractions.entityId} = linked.interaction_id
      where ${contactInteractions.kind} in ('email','meeting','call','message')
        and ${contactInteractions.occurredAt} <= ${asOf}::timestamptz
        and ${context.readable(contactInteractions.entityId, "view", "contact_interaction")})`;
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
