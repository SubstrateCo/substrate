import {
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { calendarApi, type CalendarAction } from "./api";
import { queryKeys, type QueryScope } from "@/queries/keys";

const calendar = (scope: QueryScope) => queryKeys.domain(scope, "calendar");
const contactMeetingsLimit = 20;

export const calendarQueries = {
  settings: (scope: QueryScope) =>
    queryOptions({
      queryKey: [...calendar(scope), "settings"],
      queryFn: ({ signal }) => calendarApi.settings(scope.organizationId, signal),
      retry: false,
    }),
  providerCalendars: (scope: QueryScope, credentialAccountId: string) =>
    queryOptions({
      queryKey: [...calendar(scope), "settings", "provider", credentialAccountId],
      queryFn: ({ signal }) =>
        calendarApi.providerCalendars(scope.organizationId, credentialAccountId, signal),
      staleTime: 0,
      retry: false,
    }),
  events: (scope: QueryScope, range: { from: string; until: string }) =>
    queryOptions({
      queryKey: [...calendar(scope), "events", range],
      queryFn: ({ signal }) => calendarApi.events(scope.organizationId, range, signal),
      retry: false,
    }),
  event: (scope: QueryScope, entityId: string | undefined) =>
    queryOptions({
      queryKey: [...calendar(scope), "event", entityId],
      queryFn: entityId
        ? ({ signal }) => calendarApi.event(scope.organizationId, entityId, signal)
        : skipToken,
      retry: false,
    }),
  contactMeetings: (scope: QueryScope, contactEntityId: string) =>
    queryOptions({
      queryKey: [...calendar(scope), "events", "contact", contactEntityId],
      queryFn: ({ signal }) =>
        calendarApi.contactMeetings(
          scope.organizationId,
          contactEntityId,
          contactMeetingsLimit,
          signal,
        ),
      retry: false,
    }),
};

/** A calendar write can change its settings, its events and their meetings; nothing else. */
export function refreshCalendar(client: QueryClient, scope: QueryScope) {
  return client.invalidateQueries({ queryKey: calendar(scope) });
}

export function useCalendarWrite(scope: QueryScope) {
  const client = useQueryClient();
  const { organizationId } = scope;
  const refresh = () => refreshCalendar(client, scope);
  return {
    connect: useMutation({
      mutationFn: (input: { credentialAccountId: string; providerCalendarIds: string[] }) =>
        calendarApi.connect(organizationId, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: {
        calendarEntityId: string;
        recordsInteractions?: boolean;
        paused?: boolean;
      }) => calendarApi.update(organizationId, input),
      onSuccess: refresh,
    }),
    action: useMutation({
      mutationFn: ({
        calendarEntityId,
        action,
      }: {
        calendarEntityId: string;
        action: CalendarAction;
      }) => calendarApi.action(organizationId, calendarEntityId, action),
      onSuccess: refresh,
    }),
    /** Asks every given calendar to sync now. */
    sync: useMutation({
      mutationFn: ({
        calendarEntityIds,
      }: {
        calendarEntityIds: string[];
        accountId: string | null;
      }) =>
        Promise.all(calendarEntityIds.map((id) => calendarApi.action(organizationId, id, "sync"))),
      onSettled: refresh,
    }),
  };
}
