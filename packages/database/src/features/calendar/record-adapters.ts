import type { RecordAdapters } from "../context/records/adapter";

/**
 * Context views do not show calendars as records, and an event's calendar is its location, so
 * neither type has structural edges to follow.
 */
export const calendarRecordAdapters = {
  calendar: { structure: [] },
  calendar_event: { structure: [] },
} as const satisfies Partial<RecordAdapters>;
