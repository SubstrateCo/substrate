import {
  interactionPeriod,
  interactionTimeline,
  type InteractionKind,
  type InteractionPeriod,
  type InteractionTimeline,
} from "@substrate/contracts/context/interactions";

import { headerOn } from "../../entities/header";
import type { RepositoryContext } from "../../repository-context";
import { parseInput } from "../../validation";
import { contactHeader } from "../record";
import { workspaceContacts } from "../workspace";
import { interactionActivityProjection, interactionRecordProjection } from "./objects";
import { and, desc, eq, exists, gte, ilike, lt, or, sql, type SQL } from "drizzle-orm";

/** The interaction has a participant that meets the condition, optionally by contact name. */
export function hasParticipant(
  context: RepositoryContext,
  condition: SQL | undefined,
  named = false,
) {
  const { contactInteractions, interactionParticipants } = workspaceContacts(
    context.scope.organizationId,
  );
  const query = context.db
    .select({ one: sql`1` })
    .from(interactionParticipants)
    .$dynamic();
  const joined = named
    ? query.innerJoin(
        contactHeader,
        headerOn(contactHeader, {
          organizationId: interactionParticipants.organizationId,
          entityId: interactionParticipants.contactEntityId,
        }),
      )
    : query;
  return exists(
    joined.where(
      and(
        eq(interactionParticipants.organizationId, contactInteractions.organizationId),
        eq(interactionParticipants.interactionEntityId, contactInteractions.entityId),
        condition,
      ),
    ),
  );
}

export const readableInteractionPeriod = (
  context: RepositoryContext,
  input: InteractionPeriod & { allTime?: "true" },
) => {
  const { contactInteractions } = workspaceContacts(context.scope.organizationId);
  return and(
    eq(contactInteractions.organizationId, context.scope.organizationId),
    input.allTime ? undefined : gte(contactInteractions.occurredAt, new Date(input.from)),
    input.allTime ? undefined : lt(contactInteractions.occurredAt, new Date(input.until)),
    input.loggedBy === "me"
      ? eq(contactInteractions.createdByActorEntityId, context.scope.actorEntityId)
      : undefined,
    context.readable(contactInteractions.entityId, "view", "contact_interaction"),
  );
};

export function interactionWorkspaceRepository(context: RepositoryContext) {
  const { db } = context;
  const { contactInteractions, interactionParticipants } = workspaceContacts(
    context.scope.organizationId,
  );
  return {
    async workspaceActivity(input: InteractionPeriod, extraCondition?: SQL) {
      const value = parseInput(interactionPeriod, input);
      const condition = and(readableInteractionPeriod(context, value), extraCondition);
      const period = db
        .$with("period_interactions")
        .as(
          db
            .select(interactionActivityProjection(context.scope.organizationId))
            .from(contactInteractions)
            .where(condition),
        );
      const day = sql`to_char(period_day.occurred_at at time zone ${value.timeZone}, 'YYYY-MM-DD')`;
      const [row] = await db
        .with(period)
        .select({
          total: sql<number>`count(*)`.mapWith(Number),
          meetingsAndCalls:
            sql<number>`count(*) filter (where ${period.kind} in ('meeting', 'call'))`.mapWith(
              Number,
            ),
          recordedMinutes:
            sql<number>`coalesce(sum(extract(epoch from (${period.endedAt} - ${period.occurredAt})) / 60) filter (where ${period.kind} in ('meeting', 'call')), 0)`.mapWith(
              Number,
            ),
          published:
            sql<number>`count(*) filter (where ${period.origin} = 'message_publication')`.mapWith(
              Number,
            ),
          contacts:
            sql<number>`(SELECT count(DISTINCT p.contact_entity_id) FROM period_interactions period_contact
            JOIN ${interactionParticipants} p ON p.organization_id = period_contact.organization_id
              AND p.interaction_entity_id = period_contact.entity_id)`.mapWith(Number),
          activity: sql<{ day: string; kind: InteractionKind; count: number }[]>`(
            SELECT coalesce(json_agg(json_build_object('day', d.day, 'kind', d.kind, 'count', d.count)
              ORDER BY d.day, d.kind), '[]'::json)
            FROM (SELECT ${day} AS day, period_day.kind, count(*) AS count
              FROM period_interactions period_day GROUP BY 1, 2) d)`,
        })
        .from(period);
      const { activity, ...summary } = row!;
      return { summary, activity };
    },
    async workspaceTimeline(input: InteractionTimeline, condition?: SQL) {
      const value = parseInput(interactionTimeline, input);
      const pattern = value.search ? `%${value.search.replace(/[\\%_]/g, "\\$&")}%` : undefined;
      const rows = await db
        .select(interactionRecordProjection(context.scope.organizationId))
        .from(contactInteractions)
        .where(
          and(
            readableInteractionPeriod(context, value),
            condition,
            value.contactEntityId
              ? hasParticipant(
                  context,
                  eq(interactionParticipants.contactEntityId, value.contactEntityId),
                )
              : undefined,
            value.kind ? eq(contactInteractions.kind, value.kind) : undefined,
            value.origin ? eq(contactInteractions.origin, value.origin) : undefined,
            pattern
              ? or(
                  ilike(contactInteractions.summary, pattern),
                  hasParticipant(context, ilike(contactHeader.title, pattern), true),
                )
              : undefined,
            value.beforeOccurredAt && value.beforeEntityId
              ? sql`(date_trunc('milliseconds', ${contactInteractions.occurredAt}), ${contactInteractions.entityId}) < (date_trunc('milliseconds', ${value.beforeOccurredAt}::timestamptz), ${value.beforeEntityId}::uuid)`
              : undefined,
          ),
        )
        .orderBy(
          sql`date_trunc('milliseconds', ${contactInteractions.occurredAt}) DESC`,
          desc(contactInteractions.entityId),
        )
        .limit(51);
      const items = rows.slice(0, 50);
      const last = items.at(-1);
      return {
        items,
        nextCursor:
          rows.length > 50 && last
            ? { beforeOccurredAt: last.occurredAt.toISOString(), beforeEntityId: last.entityId }
            : null,
      };
    },
  };
}
