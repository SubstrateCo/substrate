import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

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

function useCalendarInvalidation(organizationId: string) {
  const client = useQueryClient();
  return () => invalidateCalendars(client, organizationId);
}

export function useConnectCalendars(organizationId: string) {
  const invalidate = useCalendarInvalidation(organizationId);
  return useMutation({
    mutationFn: (data: { credentialAccountId: string; providerCalendarIds: string[] }) =>
      connectCalendars({ data: { organizationId, ...data } }),
    onSuccess: invalidate,
  });
}

export function useUpdateCalendar(organizationId: string) {
  const invalidate = useCalendarInvalidation(organizationId);
  return useMutation({
    mutationFn: (data: {
      calendarEntityId: string;
      recordsInteractions?: boolean;
      paused?: boolean;
    }) => updateCalendar({ data: { organizationId, ...data } }),
    onSuccess: invalidate,
  });
}

export function useCalendarAction(organizationId: string) {
  const invalidate = useCalendarInvalidation(organizationId);
  return useMutation({
    mutationFn: (data: { calendarEntityId: string; action: CalendarAction }) =>
      runCalendarAction({ data: { organizationId, ...data } }),
    onSuccess: invalidate,
  });
}

/** Asks every given calendar to sync now. */
export function useSyncCalendars(organizationId: string) {
  const invalidate = useCalendarInvalidation(organizationId);
  return useMutation({
    mutationFn: ({
      calendarEntityIds,
    }: {
      calendarEntityIds: string[];
      accountId: string | null;
    }) =>
      Promise.all(
        calendarEntityIds.map((calendarEntityId) =>
          runCalendarAction({ data: { organizationId, calendarEntityId, action: "sync" } }),
        ),
      ),
    onSettled: invalidate,
  });
}
