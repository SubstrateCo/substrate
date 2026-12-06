import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import {
  getCalendarEvent,
  getCalendarSettings,
  getInteractionSources,
  listCalendarEvents,
  listContactMeetings,
  listProviderCalendars,
} from "@/api/calendar/requests";

export const calendarSettingsOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.calendarSettings(organizationId),
    queryFn: ({ signal }) => getCalendarSettings({ data: { organizationId }, signal }),
    retry: false,
    meta: { refreshError: "Couldn’t refresh your calendars" },
  });

export const providerCalendarsOptions = (organizationId: string, credentialAccountId: string) =>
  queryOptions({
    queryKey: [...queryKeys.calendarSettings(organizationId), "provider", credentialAccountId],
    queryFn: ({ signal }) =>
      listProviderCalendars({ data: { organizationId, credentialAccountId }, signal }),
    staleTime: 0,
    retry: false,
  });

export const calendarEventsOptions = (
  organizationId: string,
  range: { from: string; until: string },
) =>
  queryOptions({
    queryKey: [...queryKeys.calendarEvents(organizationId), range],
    queryFn: ({ signal }) => listCalendarEvents({ data: { organizationId, ...range }, signal }),
    retry: false,
  });

export const calendarEventOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.calendarEvent(organizationId, entityId),
    queryFn: ({ signal }) => getCalendarEvent({ data: { organizationId, entityId }, signal }),
    retry: false,
    meta: { refreshError: "Couldn’t refresh this event" },
  });

/** An event names contacts: its interactions' participants and the attendees that match one. */
export const calendarEventCache = cachedQuery<typeof calendarEventOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, [...queryKeys.calendar(""), "event"]),
  shows: (event) => ({
    links: [
      ...event.interactions.map((interaction) => interaction.contactEntityId),
      ...event.attendees.flatMap((attendee) =>
        attendee.contact ? [attendee.contact.entityId] : [],
      ),
    ],
  }),
});

const contactMeetingsLimit = 20;

export const contactMeetingsOptions = (organizationId: string, contactEntityId: string) =>
  queryOptions({
    queryKey: [...queryKeys.calendarEvents(organizationId), "contact", contactEntityId],
    queryFn: ({ signal }) =>
      listContactMeetings({
        data: { organizationId, contactEntityId, limit: contactMeetingsLimit },
        signal,
      }),
    retry: false,
    meta: { refreshError: "Couldn’t refresh meetings" },
  });

export const interactionSourcesOptions = (
  organizationId: string,
  interactionEntityIds: string[],
) => {
  const ids = [...interactionEntityIds].sort();
  return queryOptions({
    queryKey: [...queryKeys.calendar(organizationId), "interaction-sources", ids],
    queryFn: ({ signal }) =>
      getInteractionSources({ data: { organizationId, interactionEntityIds: ids }, signal }),
    enabled: ids.length > 0,
    retry: false,
  });
};
