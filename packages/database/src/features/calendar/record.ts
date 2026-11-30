import { headerAlias, headerOn } from "../../core/entities/header";
import { calendarEvents, calendars } from "./schema";
import { getTableColumns } from "drizzle-orm";

export const calendarHeader = headerAlias("calendar_header");
export const calendarHeaderOn = headerOn(calendarHeader, calendars);
export const eventHeader = headerAlias("event_header");
export const eventHeaderOn = headerOn(eventHeader, calendarEvents);

/** A calendar with its header fields under their API names. Join `calendarHeader` to read it. */
export const calendarRecord = { ...getTableColumns(calendars), name: calendarHeader.title };

/** An event with its header fields under their API names. Join `eventHeader` to read it. */
export const eventRecord = { ...getTableColumns(calendarEvents), title: eventHeader.title };

export type CalendarRow = typeof calendars.$inferSelect & { name: string };
export type EventRow = typeof calendarEvents.$inferSelect & { title: string };
