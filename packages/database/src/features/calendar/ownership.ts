import { user } from "../../core/authentication/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import { calendarEventAttendees, calendarEvents, calendars } from "./schema";
import {
  and,
  asc,
  eq,
  getTableColumns,
  getTableName,
  sql,
  type Column,
  type SQL,
  type Table,
} from "drizzle-orm";

/**
 * A column named with its table or alias. Drizzle leaves columns unqualified in a single-table
 * query, also inside nested SQL, so the correlated subqueries below name every column in full.
 */
function column(alias: string, name: Column) {
  return sql`${sql.identifier(alias)}.${sql.identifier(name.name)}`;
}

/** A column of the outer query, named with its table so a subquery cannot shadow it. */
function outer(table: Table, name: Column) {
  return column(getTableName(table), name);
}

/** SQL: a verified member of the organization other than the owner uses the email. */
function anotherMemberUses(organizationId: SQL, ownerUserId: SQL, email: SQL) {
  return sql`EXISTS (
    SELECT 1 FROM ${member} other_member
    JOIN ${user} other_user ON ${column("other_user", user.id)} = ${column("other_member", member.userId)}
    WHERE ${column("other_member", member.organizationId)} = ${organizationId}
      AND ${column("other_user", user.id)} <> ${ownerUserId}
      AND ${column("other_user", user.emailVerified)}
      AND lower(${column("other_user", user.email)}) = lower(${email})
  )`;
}

/**
 * SQL: the `calendar_event_attendees` row is its calendar's owner. Providers mark as self the
 * person whose calendar holds the copy, so on a calendar another member shared, self is that
 * member. The owner is the attendee with their verified email, or a self that no other member is.
 */
export function isOwnerAttendee() {
  const attendee = (name: Column) => outer(calendarEventAttendees, name);
  const event = (name: Column) => column("owner_event", name);
  const calendar = (name: Column) => column("owner_calendar", name);
  const owner = (name: Column) => column("owner_user", name);
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${calendarEvents} owner_event
    JOIN ${calendars} owner_calendar
      ON ${calendar(calendars.organizationId)} = ${event(calendarEvents.organizationId)}
      AND ${calendar(calendars.entityId)} = ${event(calendarEvents.calendarEntityId)}
    JOIN ${user} owner_user ON ${owner(user.id)} = ${calendar(calendars.ownerUserId)}
    WHERE ${event(calendarEvents.organizationId)} = ${attendee(calendarEventAttendees.organizationId)}
      AND ${event(calendarEvents.entityId)} = ${attendee(calendarEventAttendees.eventEntityId)}
      AND (
        (${owner(user.emailVerified)}
          AND lower(${owner(user.email)}) = ${attendee(calendarEventAttendees.normalizedEmail)})
        OR (${attendee(calendarEventAttendees.isSelf)} AND NOT ${anotherMemberUses(
          calendar(calendars.organizationId),
          calendar(calendars.ownerUserId),
          attendee(calendarEventAttendees.normalizedEmail),
        )})
      )
  )`;
}

/** An event's attendees by email, each marked when they are the calendar owner. */
export function eventAttendees(
  db: DatabaseExecutor,
  organizationId: string,
  eventEntityId: string,
) {
  return db
    .select({ ...getTableColumns(calendarEventAttendees), isOwner: isOwnerAttendee() })
    .from(calendarEventAttendees)
    .where(
      and(
        eq(calendarEventAttendees.organizationId, organizationId),
        eq(calendarEventAttendees.eventEntityId, eventEntityId),
      ),
    )
    .orderBy(asc(calendarEventAttendees.normalizedEmail));
}

/** SQL: the `calendars` row is another member's calendar, such as their shared primary calendar. */
export function belongsToAnotherMember() {
  return sql<boolean>`${anotherMemberUses(
    outer(calendars, calendars.organizationId),
    outer(calendars, calendars.ownerUserId),
    outer(calendars, calendars.providerCalendarId),
  )}`;
}
