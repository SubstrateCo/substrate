import { qualifyMeeting } from "@substrate/contracts/calendar/qualification";
import type { InteractionParticipantRole } from "@substrate/contracts/context/interactions";

import { matchPeopleByEmail, type EmailContactMatch } from "../../../core/contacts/email";
import { normalizedIdentifier } from "../../../core/contacts/inputs";
import {
  participantIds,
  requireParticipants,
  writeParticipants,
  type ParticipantInput,
} from "../../../core/contacts/interactions/participants";
import { workspaceContacts } from "../../../core/contacts/workspace";
import { commit, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { createdFromLink, recordCreatedFrom } from "../../../core/links/repository";
import { entityLinks } from "../../../core/links/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { workspaceContext } from "../../../core/session/workspace";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { contactApplicationRepository } from "../../contacts/repository";
import { createInteraction } from "../../context/interactions/create-interaction";
import { hintInteraction } from "../../context/interactions/interaction-activity";
import { applicationEvents } from "../../events";
import { belongsToAnotherMember, eventAttendees } from "../ownership";
import { eventHeader, eventHeaderOn, eventRecord, type EventRow } from "../record";
import { calendarEvents, calendars } from "../schema";
import { contactNameFromAttendee, isGeneratedContactName } from "./contact-name";
import { completionGates, endedMeetingsQuery } from "./queries";
import { and, asc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";

type Meeting = { organizationId: string; eventEntityId: string };
type Recorded = { interactionEntityIds: string[]; createdContactEntityIds: string[] };

const nothing = (): Recorded => ({ interactionEntityIds: [], createdContactEntityIds: [] });

/**
 * Ended meetings that may create interactions, across organizations. It takes no lease: a
 * concurrent recordMeetingInteractions for the same meeting changes nothing.
 */
export async function claimEndedMeetings(
  db: DatabaseExecutor,
  { limit, now = new Date() }: { limit: number; now?: Date },
): Promise<Meeting[]> {
  if (!Number.isInteger(limit) || limit < 1)
    throw new ValidationError("Limit must be a positive integer.");
  return endedMeetingsQuery(db, limit, now);
}

/**
 * Creates contacts and `meeting` interactions for the outside people in an ended meeting, as the
 * calendar owner. A meeting is processed once: the first run marks it, and later runs return
 * nothing. A meeting that fails a calendar gate stays unmarked, so it can qualify later.
 */
export function recordMeetingInteractions(
  db: DatabaseExecutor,
  { organizationId, eventEntityId, now = new Date() }: Meeting & { now?: Date },
): Promise<Committed<Recorded>> {
  return commit(db, async (tx) => {
    const [row] = await tx
      .select({
        event: eventRecord,
        calendar: calendars,
        belongsToAnotherMember: belongsToAnotherMember(),
        open: sql<boolean>`${completionGates()}`,
      })
      .from(calendarEvents)
      .innerJoin(eventHeader, eventHeaderOn)
      .innerJoin(
        calendars,
        and(
          eq(calendars.organizationId, calendarEvents.organizationId),
          eq(calendars.entityId, calendarEvents.calendarEntityId),
        ),
      )
      .where(
        and(
          eq(calendarEvents.organizationId, organizationId),
          eq(calendarEvents.entityId, eventEntityId),
        ),
      );
    if (!row || row.event.interactionsRecordedAt || !row.open) return nothing();
    const { event, calendar } = row;

    const attendees = await eventAttendees(tx, organizationId, eventEntityId);
    const qualification = qualifyMeeting({
      calendar: { ...calendar, belongsToAnotherMember: row.belongsToAnotherMember },
      event,
      attendees,
      now,
    });
    if (qualification.state === "upcoming") return nothing();
    if (
      qualification.state === "skipped" &&
      (qualification.reason === "interactions_off" ||
        qualification.reason === "before_interactions_from")
    )
      return nothing();

    const owner = await ownerContext(tx, calendar);
    if (!owner) return nothing();

    const [marked] = await tx
      .update(calendarEvents)
      .set({ interactionsRecordedAt: now })
      .where(
        and(
          eq(calendarEvents.organizationId, organizationId),
          eq(calendarEvents.entityId, eventEntityId),
          isNull(calendarEvents.interactionsRecordedAt),
        ),
      )
      .returning({ entityId: calendarEvents.entityId });
    if (!marked) return nothing();
    const recorded = nothing();
    await applicationEvents.emit("meeting.updated", {
      context: owner,
      before: event,
      after: { ...event, interactionsRecordedAt: now },
      changedFields: ["interactionsRecordedAt"],
      attendees,
      qualification,
      recorded,
    });
    return recorded;
  });
}

export type MeetingUpdated = {
  context: RepositoryContext;
  before: EventRow;
  after: EventRow;
  changedFields: readonly ["interactionsRecordedAt"];
  attendees: Attendee[];
  qualification: ReturnType<typeof qualifyMeeting>;
  /** IDs collected for the caller of recordMeetingInteractions, within this transaction. */
  recorded: Recorded;
};

export async function recordMeetingContacts({
  context,
  after,
  attendees,
  qualification,
  recorded,
}: MeetingUpdated) {
  if (qualification.state === "skipped" || qualification.state === "upcoming") return;
  const { people, contacts } = await outsidePeople(context, attendees);
  if (!people.length) return;
  const { participants, created } = await resolveContacts(context, people, contacts);
  recorded.createdContactEntityIds = created;
  if (participants.length)
    recorded.interactionEntityIds = await recordMeeting(context, after, participants);
}

async function ownerContext(db: DatabaseExecutor, calendar: typeof calendars.$inferSelect) {
  try {
    const { context } = await workspaceContext(db, {
      userId: calendar.ownerUserId,
      organizationId: calendar.organizationId,
    });
    return context.scope.actorEntityId === calendar.ownerActorEntityId ? context : null;
  } catch (error) {
    if (error instanceof AccessDeniedError) return null;
    throw error;
  }
}

type Attendee = Awaited<ReturnType<typeof eventAttendees>>[number];
type Person = {
  email: string;
  normalizedEmail: string;
  displayName: string | null;
  isOrganizer: boolean;
};
type Contacts = Map<string, EmailContactMatch>;

/** The outside people, and the oldest readable contact for each of their emails. */
async function outsidePeople(
  ctx: RepositoryContext,
  attendees: Attendee[],
): Promise<{ people: Person[]; contacts: Contacts }> {
  const candidates = attendees.flatMap((attendee) => {
    // Self is the owner, or on a shared calendar the member who shared it: never an outsider.
    const calendarPerson = attendee.isOwner || attendee.isSelf;
    if (calendarPerson || attendee.isResource || attendee.responseStatus === "declined") return [];
    try {
      const { value, normalizedValue } = normalizedIdentifier({
        type: "email",
        value: attendee.email,
      });
      if (!normalizedValue) return [];
      return [
        {
          email: value,
          normalizedEmail: normalizedValue,
          displayName: attendee.displayName,
          isOrganizer: attendee.isOrganizer,
        },
      ];
    } catch (error) {
      if (error instanceof ValidationError) return [];
      throw error;
    }
  });
  if (!candidates.length) return { people: [], contacts: new Map<string, EmailContactMatch>() };
  const matched = await matchPeopleByEmail(
    ctx,
    candidates.map((person) => person.normalizedEmail),
  );
  const seen = new Set<string>();
  const people = candidates.filter((person) => {
    if (matched.members.has(person.normalizedEmail) || seen.has(person.normalizedEmail))
      return false;
    seen.add(person.normalizedEmail);
    return true;
  });
  return { people, contacts: matched.contacts };
}

async function resolveContacts(ctx: RepositoryContext, people: Person[], oldest: Contacts) {
  const repository = contactApplicationRepository(ctx);
  const roles = new Map<string, InteractionParticipantRole>();
  const created: string[] = [];
  const add = (contactEntityId: string, person: Person) => {
    if (roles.get(contactEntityId) !== "organizer")
      roles.set(contactEntityId, person.isOrganizer ? "organizer" : "participant");
  };
  for (const person of people) {
    const displayName = contactNameFromAttendee(person.email, person.displayName).slice(0, 1000);
    const match = oldest.get(person.normalizedEmail);
    if (match) {
      if (match.archivedAt) continue;
      add(match.entityId, person);
      if (
        displayName !== match.displayName &&
        [match.email, person.email].some((email) =>
          isGeneratedContactName(match.displayName, email),
        )
      )
        await repository.updateContact(match.entityId, { displayName });
      continue;
    }
    const contact = await repository.createContact({ displayName });
    await repository.addIdentifier(contact.entityId, {
      type: "email",
      value: person.email,
      isPrimary: true,
    });
    created.push(contact.entityId);
    add(contact.entityId, person);
  }
  const participants = [...roles.keys()]
    .sort()
    .map((contactEntityId) => ({ contactEntityId, role: roles.get(contactEntityId) }));
  return { participants, created };
}

/**
 * One meeting occurrence across the owner's synced calendars: every copy of an invite shares its
 * iCalendar UID, and the instances of a recurring meeting share it too, so the start tells them
 * apart.
 */
function meetingSourceKey(event: { icalUid: string | null; startsAt: Date }) {
  if (!event.icalUid) return null;
  const key = `ical:${event.icalUid}@${event.startsAt.toISOString()}`;
  // Longer keys than the column allows are left unkeyed rather than failing the meeting.
  return key.length <= 2000 ? key : null;
}

/**
 * Records the owner's meeting interaction with every outside person in it. Each member in the
 * meeting has their own. When this event, or another of the owner's copies of the meeting,
 * already has the owner's interaction, it adds the people it lacks and links this copy.
 */
async function recordMeeting(ctx: RepositoryContext, event: EventRow, people: ParticipantInput[]) {
  const { organizationId, actorEntityId } = ctx.scope;
  const { contactInteractions } = workspaceContacts(organizationId);
  const sourceKey = meetingSourceKey(event);
  const [existing] = await ctx.db
    .select({ entityId: contactInteractions.entityId, occurredAt: contactInteractions.occurredAt })
    .from(contactInteractions)
    .leftJoin(
      entityLinks,
      and(
        eq(entityLinks.organizationId, contactInteractions.organizationId),
        createdFromLink(contactInteractions.entityId, event.entityId),
      ),
    )
    .where(
      and(
        eq(contactInteractions.organizationId, organizationId),
        eq(contactInteractions.createdByActorEntityId, actorEntityId),
        or(
          isNotNull(entityLinks.sourceEntityId),
          sourceKey ? eq(contactInteractions.sourceKey, sourceKey) : undefined,
        ),
      ),
    )
    .orderBy(asc(contactInteractions.entityId))
    .limit(1);
  if (!existing) {
    const interaction = await createInteraction(ctx, {
      participants: people,
      kind: "meeting",
      occurredAt: event.startsAt,
      endedAt: event.endsAt,
      summary: event.title.trim().slice(0, 10000) || "Meeting",
      source: { origin: "calendar_event", eventEntityId: event.entityId, sourceKey },
    });
    return [interaction.entityId];
  }
  const known = new Set(await participantIds(ctx, existing.entityId));
  const missing = people.filter((person) => !known.has(person.contactEntityId));
  await requireParticipants(
    ctx,
    missing.map((person) => person.contactEntityId),
  );
  const added = await writeParticipants(ctx, existing, missing);
  await recordCreatedFrom(ctx, existing.entityId, event.entityId);
  if (added.length)
    await applicationEvents.emit("interaction.updated", {
      context: ctx,
      interactionId: existing.entityId,
      before: { participants: [...known] },
      after: { participants: [...known, ...added] },
      changedFields: ["participants"],
    });
  else hintInteraction(ctx, existing.entityId);
  return [];
}
