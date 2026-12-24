import type { InteractionCalendarFilter } from "@substrate/contracts/context/interactions";

import { workspaceContacts } from "../../../core/contacts/workspace";
import { createdFromLink } from "../../../core/links/repository";
import { entityLinks } from "../../../core/links/schema";
import { appEnabledCondition } from "../../../core/permissions/app-visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { calendarEvents } from "../../calendar/schema";
import { and, eq, exists, inArray, not } from "drizzle-orm";

/**
 * Included calendars keep only interactions recorded from them. Excluded calendars drop the
 * interactions recorded from them and keep every other interaction, manual ones included.
 */
export function interactionCalendarFilter(
  context: RepositoryContext,
  filter: InteractionCalendarFilter,
) {
  const included = filter.sourceCalendarEntityIds;
  const excluded = filter.excludedSourceCalendarEntityIds;
  return and(
    included?.length ? recordedFrom(context, included) : undefined,
    excluded?.length ? not(recordedFrom(context, excluded)) : undefined,
  );
}

function recordedFrom(context: RepositoryContext, calendarEntityIds: string[]) {
  const { contactInteractions } = workspaceContacts(context.scope.organizationId);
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
            createdFromLink(contactInteractions.entityId, calendarEvents.entityId),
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
