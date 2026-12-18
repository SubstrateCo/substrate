import { searchDocument } from "../../core/search/indexing";
import { matchesWords } from "../../core/search/matching";
import type { RecordAdapters } from "../context/records/adapter";
import { calendarEvents } from "./schema";
import { sql } from "drizzle-orm";

/**
 * Context views do not show calendars as records, and an event's calendar is its location, so
 * neither type has structural edges to follow.
 */
export const calendarRecordAdapters = {
  calendar: { structure: [] },
  calendar_event: {
    structure: [],
    contentSearch: ({ organizationId, entityId }, { words }) =>
      sql`EXISTS (SELECT 1 FROM ${calendarEvents}
        WHERE ${calendarEvents.organizationId} = ${organizationId}
          AND ${calendarEvents.entityId} = ${entityId}
          AND ${matchesWords(searchDocument(sql`coalesce(${calendarEvents.description}, '')`, sql`coalesce(${calendarEvents.location}, '')`), words)})`,
  },
} as const satisfies Partial<RecordAdapters>;
