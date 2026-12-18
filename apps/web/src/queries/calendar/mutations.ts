import type { QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation, useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { invalidateTargets } from "../targets";
import {
  connectCalendars,
  runCalendarAction,
  updateCalendar,
  type CalendarAction,
} from "@/api/calendar/requests";

export function invalidateCalendars(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.calendar(organizationId) }]);
}

export function useConnectCalendars(organizationId: string) {
  return useInvalidatingMutation(
    (data: { credentialAccountId: string; providerCalendarIds: string[] }) =>
      connectCalendars({ data: { organizationId, ...data } }),
    (client) => invalidateCalendars(client, organizationId),
  );
}

export function useUpdateCalendar(organizationId: string) {
  return useInvalidatingMutation(
    (data: { calendarEntityId: string; recordsInteractions?: boolean; paused?: boolean }) =>
      updateCalendar({ data: { organizationId, ...data } }),
    (client) => invalidateCalendars(client, organizationId),
  );
}

export function useCalendarAction(organizationId: string) {
  return useInvalidatingMutation(
    (data: { calendarEntityId: string; action: CalendarAction }) =>
      runCalendarAction({ data: { organizationId, ...data } }),
    (client) => invalidateCalendars(client, organizationId),
  );
}

/** Asks every given calendar to sync now. */
export function useSyncCalendars(organizationId: string) {
  return useSettlingMutation(
    ({ calendarEntityIds }: { calendarEntityIds: string[]; accountId: string | null }) =>
      Promise.all(
        calendarEntityIds.map((calendarEntityId) =>
          runCalendarAction({ data: { organizationId, calendarEntityId, action: "sync" } }),
        ),
      ),
    (client) => invalidateCalendars(client, organizationId),
  );
}
