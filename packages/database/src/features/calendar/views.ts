import type {
  AttendeeResponseStatus,
  CalendarEventSummary,
  CalendarView,
} from "@substrate/contracts/calendar";

import type { CalendarRow, EventRow } from "./record";

export function effectiveSyncStatus(row: Pick<CalendarRow, "credentialAccountId" | "syncStatus">) {
  return row.credentialAccountId ? row.syncStatus : "disconnected";
}

export function presentCalendar(row: CalendarRow): CalendarView {
  const now = new Date();
  return {
    entityId: row.entityId,
    provider: row.provider,
    credentialAccountId: row.credentialAccountId,
    providerCalendarId: row.providerCalendarId,
    name: row.name,
    color: row.color,
    timeZone: row.timeZone,
    isPrimary: row.isPrimary,
    recordsInteractions: row.recordsInteractions,
    syncStatus: effectiveSyncStatus(row),
    syncErrorCode: row.syncErrorCode,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    nextSyncAt: row.nextSyncAt?.toISOString() ?? null,
    syncing: !!row.syncLeaseExpiresAt && row.syncLeaseExpiresAt > now,
    interactionsFrom: row.interactionsFrom.toISOString(),
    syncWindowStart: row.syncWindowStart.toISOString(),
  };
}

export function presentEventSummary(
  event: Pick<
    EventRow,
    | "entityId"
    | "calendarEntityId"
    | "title"
    | "startsAt"
    | "endsAt"
    | "allDay"
    | "status"
    | "kind"
    | "location"
    | "conferenceUrl"
    | "icalUid"
  >,
  calendar: Pick<CalendarRow, "name" | "color">,
  attendeeCount: number,
  selfResponseStatus: AttendeeResponseStatus | null,
): CalendarEventSummary {
  return {
    entityId: event.entityId,
    calendarEntityId: event.calendarEntityId,
    calendarName: calendar.name,
    color: calendar.color,
    title: event.title,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    allDay: event.allDay,
    status: event.status,
    kind: event.kind,
    location: event.location,
    conferenceUrl: event.conferenceUrl,
    attendeeCount,
    selfResponseStatus,
    icalUid: event.icalUid,
  };
}
