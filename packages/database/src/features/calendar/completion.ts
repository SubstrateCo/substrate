import { qualifyMeeting } from "@substrate/contracts/calendar/qualification";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { user } from "../../core/authentication/schema";
import { normalizedIdentifier } from "../../core/contacts/inputs";
import { contactInteractions } from "../../core/contacts/interactions/interactions.schema";
import { contactIdentifiers, contacts } from "../../core/contacts/schema";
import { commit, type Committed } from "../../core/effects";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { relatedLink, relatedPair } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import { member } from "../../core/organizations/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError, ValidationError } from "../../errors";
import { contactApplicationRepository } from "../contacts/repository";
import { recordCrmActivity } from "../crm/activity/activity";
import { crmContactProfiles } from "../crm/schema";
import { completionGates, endedMeetingsQuery } from "./completion-queries";
import { contactNameFromAttendee, isGeneratedContactName } from "./contact-name";
import { belongsToAnotherMember, eventAttendees } from "./ownership";
import { calendarEvents, calendars } from "./schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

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
        event: calendarEvents,
        calendar: calendars,
        belongsToAnotherMember: belongsToAnotherMember(),
        open: sql<boolean>`${completionGates()}`,
      })
      .from(calendarEvents)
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
    if (!marked || qualification.state === "skipped") return nothing();

    const people = await outsidePeople(owner, attendees);
    if (!people.length) return nothing();
    const { contactIds, created } = await resolveContacts(owner, people);
    if (!contactIds.length) return { interactionEntityIds: [], createdContactEntityIds: created };
    return {
      interactionEntityIds: await createInteractions(owner, event, contactIds),
      createdContactEntityIds: created,
    };
  });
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
type Person = { email: string; normalizedEmail: string; displayName: string | null };

async function outsidePeople(ctx: RepositoryContext, attendees: Attendee[]): Promise<Person[]> {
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
        { email: value, normalizedEmail: normalizedValue, displayName: attendee.displayName },
      ];
    } catch (error) {
      if (error instanceof ValidationError) return [];
      throw error;
    }
  });
  if (!candidates.length) return [];
  const emails = [...new Set(candidates.map((person) => person.email.toLowerCase()))];
  const members = await ctx.db
    .select({ email: sql<string>`lower(${user.email})` })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(
      and(
        eq(member.organizationId, ctx.scope.organizationId),
        eq(user.emailVerified, true),
        inArray(sql`lower(${user.email})`, emails),
      ),
    );
  const memberEmails = new Set(members.map((row) => row.email));
  const seen = new Set<string>();
  return candidates.filter((person) => {
    if (memberEmails.has(person.email.toLowerCase()) || seen.has(person.normalizedEmail))
      return false;
    seen.add(person.normalizedEmail);
    return true;
  });
}

async function resolveContacts(ctx: RepositoryContext, people: Person[]) {
  const matches = await ctx.db
    .select({
      normalizedEmail: contactIdentifiers.normalizedValue,
      email: contactIdentifiers.value,
      contactEntityId: contacts.entityId,
      contactName: contacts.displayName,
      archivedAt: crmContactProfiles.archivedAt,
    })
    .from(contactIdentifiers)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, contactIdentifiers.organizationId),
        eq(contacts.entityId, contactIdentifiers.contactEntityId),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, contacts.organizationId),
        eq(entities.entityId, contacts.entityId),
        isNull(entities.deletedAt),
      ),
    )
    .leftJoin(
      crmContactProfiles,
      and(
        eq(crmContactProfiles.organizationId, contacts.organizationId),
        eq(crmContactProfiles.contactEntityId, contacts.entityId),
      ),
    )
    .where(
      and(
        eq(contactIdentifiers.organizationId, ctx.scope.organizationId),
        eq(contactIdentifiers.type, "email"),
        inArray(
          contactIdentifiers.normalizedValue,
          people.map((person) => person.normalizedEmail),
        ),
        ctx.readable(contacts.entityId, "view", "contact"),
      ),
    )
    .orderBy(asc(entities.createdAt), asc(entities.entityId));
  const oldest = new Map<string, (typeof matches)[number]>();
  for (const match of matches)
    if (match.normalizedEmail && !oldest.has(match.normalizedEmail))
      oldest.set(match.normalizedEmail, match);

  const repository = contactApplicationRepository(ctx);
  const contactIds = new Set<string>();
  const created: string[] = [];
  for (const person of people) {
    const displayName = contactNameFromAttendee(person.email, person.displayName).slice(0, 1000);
    const match = oldest.get(person.normalizedEmail);
    if (match) {
      if (match.archivedAt) continue;
      contactIds.add(match.contactEntityId);
      if (
        displayName !== match.contactName &&
        [match.email, person.email].some((email) =>
          isGeneratedContactName(match.contactName, email),
        )
      )
        await repository.updateContact(match.contactEntityId, { displayName });
      continue;
    }
    const contact = await repository.createContact({ displayName });
    await repository.addIdentifier(contact.entityId, {
      type: "email",
      value: person.email,
      isPrimary: true,
    });
    created.push(contact.entityId);
    contactIds.add(contact.entityId);
  }
  return { contactIds: [...contactIds].sort(), created };
}

/**
 * One meeting occurrence across synced calendars: every copy of an invite shares its iCalendar
 * UID, and the instances of a recurring meeting share it too, so the start tells them apart.
 */
function meetingSourceKey(event: { icalUid: string | null; startsAt: Date }) {
  if (!event.icalUid) return null;
  const key = `ical:${event.icalUid}@${event.startsAt.toISOString()}`;
  // Longer keys than the column allows are left unkeyed rather than failing the meeting.
  return key.length <= 2000 ? key : null;
}

async function createInteractions(
  ctx: RepositoryContext,
  event: typeof calendarEvents.$inferSelect,
  contactIds: string[],
) {
  const { organizationId, actorEntityId } = ctx.scope;
  const parents = await ctx.requireStructuralAccessAll(contactIds, "edit");
  const linked = await ctx.db
    .select({ contactEntityId: contactInteractions.contactEntityId })
    .from(contactInteractions)
    .innerJoin(
      entityLinks,
      and(
        eq(entityLinks.organizationId, contactInteractions.organizationId),
        relatedLink(event.entityId, contactInteractions.entityId),
      ),
    )
    .where(
      and(
        eq(contactInteractions.organizationId, organizationId),
        inArray(contactInteractions.contactEntityId, contactIds),
      ),
    );
  const done = new Set(linked.map((row) => row.contactEntityId));
  const sourceKey = meetingSourceKey(event);
  // Another synced copy of the same meeting may have recorded it already, as another owner.
  const recorded = sourceKey
    ? await ctx.db
        .select({
          entityId: contactInteractions.entityId,
          contactEntityId: contactInteractions.contactEntityId,
        })
        .from(contactInteractions)
        .where(
          and(
            eq(contactInteractions.organizationId, organizationId),
            inArray(contactInteractions.contactEntityId, contactIds),
            eq(contactInteractions.sourceKey, sourceKey),
          ),
        )
    : [];
  const summary = event.title.trim().slice(0, 10000) || "Meeting";
  const interactionIds: string[] = [];
  for (const parent of parents) {
    const contactEntityId = parent.entity.entityId;
    if (done.has(contactEntityId)) continue;
    const existing = recorded.find((row) => row.contactEntityId === contactEntityId);
    if (existing) {
      // Link this copy too, so each owner's event shows the one interaction.
      await ctx.db
        .insert(entityLinks)
        .values({
          organizationId,
          ...relatedPair(existing.entityId, event.entityId),
          relationType: "related_to",
          createdByActorEntityId: actorEntityId,
        })
        .onConflictDoNothing();
      continue;
    }
    const entity = await ctx.createChildEntity("contact_interaction", parent);
    await ctx.db.insert(contactInteractions).values({
      entityId: entity.entityId,
      organizationId,
      entityType: "contact_interaction",
      contactEntityId,
      kind: "meeting",
      occurredAt: event.startsAt,
      endedAt: event.endsAt,
      summary,
      origin: "calendar_event",
      sourceKey,
      createdByActorEntityId: actorEntityId,
    });
    await ctx.db.insert(entityLinks).values({
      organizationId,
      ...relatedPair(entity.entityId, event.entityId),
      relationType: "related_to",
      createdByActorEntityId: actorEntityId,
    });
    await ctx.touch(contactEntityId);
    await recordCrmActivity(
      ctx,
      {
        entityId: contactEntityId,
        action: "interaction_created",
        relatedEntityId: entity.entityId,
      },
      parent,
    );
    ctx.effects.hint({
      audience: realtimeKeys.entity(organizationId, contactEntityId),
      domain: "context",
    });
    interactionIds.push(entity.entityId);
  }
  return interactionIds;
}
