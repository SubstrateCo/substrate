import type { InteractionPeriod } from "@substrate/contracts/context/interactions";

import { contactInteractions } from "../../../core/contacts/interactions/interactions.schema";
import { entityLinks } from "../../../core/links/schema";
import { appEnabledCondition } from "../../../core/permissions/app-visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { calendarEvents } from "../../calendar/schema";
import { and, eq, exists, inArray, not, or } from "drizzle-orm";

type CalendarFilter = Pick<
  InteractionPeriod,
  "sourceCalendarEntityIds" | "excludedSourceCalendarEntityIds"
>;

/**
 * Included calendars keep only interactions recorded from them. Excluded calendars drop the
 * interactions recorded from them and keep every other interaction, manual ones included.
 */
export function interactionCalendarFilter(context: RepositoryContext, filter: CalendarFilter) {
  const included = filter.sourceCalendarEntityIds;
  const excluded = filter.excludedSourceCalendarEntityIds;
  return and(
    included?.length ? recordedFrom(context, included) : undefined,
    excluded?.length ? not(recordedFrom(context, excluded)) : undefined,
  );
}

function recordedFrom(context: RepositoryContext, calendarEntityIds: string[]) {
  return and(
    eq(contactInteractions.origin, "calendar_event"),
    appEnabledCondition(context.scope.organizationId, "calendar"),
    exists(
      context.db
        .select({ entityId: calendarEvents.entityId })
        .from(calendarEvents)
        .innerJoin(
          entityLinks,
          and(
            eq(entityLinks.organizationId, calendarEvents.organizationId),
            eq(entityLinks.relationType, "related_to"),
            or(
              and(
                eq(entityLinks.sourceEntityId, contactInteractions.entityId),
                eq(entityLinks.targetEntityId, calendarEvents.entityId),
              ),
              and(
                eq(entityLinks.targetEntityId, contactInteractions.entityId),
                eq(entityLinks.sourceEntityId, calendarEvents.entityId),
              ),
            ),
          ),
        )
        .where(
          and(
            eq(calendarEvents.organizationId, context.scope.organizationId),
            inArray(calendarEvents.calendarEntityId, calendarEntityIds),
            context.readable(calendarEvents.entityId),
          ),
        ),
    ),
  )!;
}
