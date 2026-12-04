import type { AttendeeResponseStatus, CalendarEventKind } from "@substrate/contracts/calendar";

import { rootEntityValues } from "../core/entities/identity";
import * as schema from "../schema";
import type { setupDatabase } from "./database/database";

type Fixture = ReturnType<typeof setupDatabase>;

export interface TestAttendee {
  email: string;
  displayName?: string | null;
  responseStatus?: AttendeeResponseStatus;
  isSelf?: boolean;
  isResource?: boolean;
  isOrganizer?: boolean;
}

export async function enableCalendar(f: Fixture, organizationId = f.orgA) {
  await f.verifyEmails();
  await f.db
    .insert(schema.organizationApps)
    .values({ organizationId, appId: "calendar", enabled: true });
}

export async function insertCalendar(
  f: Fixture,
  options: {
    recordsInteractions?: boolean;
    interactionsFrom?: Date;
    /** Defaults to Alice. */
    owner?: { userId: string; actorEntityId: string };
    /** A person's address for their primary calendar, as Google names it. */
    providerCalendarId?: string;
  } = {},
) {
  const owner = options.owner ?? { userId: "alice", actorEntityId: f.alice };
  const entity = rootEntityValues(f.orgA, "calendar");
  await f.db
    .insert(schema.entities)
    .values({ ...entity, title: "Alice", createdByActorEntityId: owner.actorEntityId });
  await f.db.insert(schema.entityGrants).values({
    organizationId: f.orgA,
    entityId: entity.entityId,
    actorEntityId: owner.actorEntityId,
    level: "owner",
  });
  const start = options.interactionsFrom ?? new Date("2026-01-01T00:00:00Z");
  await f.db.insert(schema.calendars).values({
    entityId: entity.entityId,
    organizationId: f.orgA,
    entityType: "calendar",
    ownerActorEntityId: owner.actorEntityId,
    ownerUserId: owner.userId,
    provider: "google",
    providerCalendarId: options.providerCalendarId ?? `primary-${entity.entityId}`,
    recordsInteractions: options.recordsInteractions ?? true,
    interactionsFrom: start,
    syncWindowStart: start,
    syncStatus: "disconnected",
  });
  return entity.entityId;
}

export async function insertMeeting(
  f: Fixture,
  calendarEntityId: string,
  options: {
    title?: string;
    kind?: CalendarEventKind;
    visibility?: "default" | "private";
    startsAt?: Date;
    endsAt?: Date;
    attendees?: TestAttendee[];
    icalUid?: string;
    /**
     * The calendar's own person, whom Google marks as self. Defaults to Alice. Null leaves them
     * out, as Google does when an invite names only them.
     */
    selfEmail?: string | null;
  } = {},
) {
  const entityId = crypto.randomUUID();
  await f.db.insert(schema.entities).values({
    entityId,
    organizationId: f.orgA,
    entityType: "calendar_event",
    accessEntityId: calendarEntityId,
    title: options.title ?? "Quarterly review",
  });
  const endsAt = options.endsAt ?? new Date("2026-11-10T10:30:00Z");
  await f.db.insert(schema.calendarEvents).values({
    entityId,
    organizationId: f.orgA,
    entityType: "calendar_event",
    calendarEntityId,
    providerEventId: entityId,
    icalUid: options.icalUid ?? null,
    kind: options.kind ?? "default",
    status: "confirmed",
    visibility: options.visibility ?? "default",
    startsAt: options.startsAt ?? new Date(endsAt.getTime() - 30 * 60_000),
    endsAt,
    syncGeneration: 0,
  });
  const attendees = options.attendees ?? [];
  const selfEmail = options.selfEmail === undefined ? "alice@example.com" : options.selfEmail;
  const self: TestAttendee[] =
    selfEmail === null || attendees.some((attendee) => attendee.isSelf)
      ? []
      : [{ email: selfEmail, isSelf: true, responseStatus: "accepted" }];
  await f.db.insert(schema.calendarEventAttendees).values(
    [...self, ...attendees].map((attendee) => ({
      organizationId: f.orgA,
      eventEntityId: entityId,
      email: attendee.email,
      normalizedEmail: attendee.email.toLowerCase(),
      displayName: attendee.displayName ?? null,
      responseStatus: attendee.responseStatus ?? "accepted",
      isSelf: attendee.isSelf ?? false,
      isResource: attendee.isResource ?? false,
      isOrganizer: attendee.isOrganizer ?? false,
    })),
  );
  return entityId;
}
