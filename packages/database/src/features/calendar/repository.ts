import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import {
  backfillPastDays,
  calendarProviders,
  gmailDuplicateWindowMs,
  initialSyncPastDays,
  type AttendeeResponseStatus,
  type AttendeeRole,
  type CalendarAccountView,
  type CalendarEventDetail,
  type CalendarEventSummary,
  type CalendarSettingsView,
  type CalendarView,
  type InteractionSourceEvent,
  type MeetingOutcome,
  type ProviderCalendar,
} from "@substrate/contracts/calendar";
import type {
  CalendarEventRangeInput,
  CalendarUpdateInput,
} from "@substrate/contracts/calendar/input";
import { qualifyMeeting } from "@substrate/contracts/calendar/qualification";
import { recordHint } from "@substrate/contracts/realtime";

import { requireAppEnabled } from "../../core/apps/access";
import { account } from "../../core/authentication/schema";
import { matchPeopleByEmail, normalizeEmail } from "../../core/contacts/email";
import { contactHeader } from "../../core/contacts/record";
import { workspaceContacts } from "../../core/contacts/workspace";
import { headerOn } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { createdFromLink } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import { objectProjection } from "../../core/objects";
import type { RepositoryContext } from "../../core/repository-context";
import { containsText } from "../../core/search/matching";
import { AccessDeniedError, ConflictError, mapPostgresError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { calendarEventObject, calendarObject, eventSummaryProjection } from "./objects";
import { belongsToAnotherMember, eventAttendees, isOwnerAttendee } from "./ownership";
import {
  calendarHeader,
  calendarHeaderOn,
  calendarRecord,
  eventHeader,
  eventHeaderOn,
  eventRecord,
  type CalendarRow,
} from "./record";
import { calendarEventAttendees, calendarEvents, calendars } from "./schema";
import { hasCalendarScope } from "./scope";
import { effectiveSyncStatus, presentCalendar, presentEventSummary } from "./views";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

const counterparts = alias(calendarEvents, "counterpart_events");
const counterpartCalendars = alias(calendars, "counterpart_calendars");
const eventCalendarOn = and(
  eq(calendars.organizationId, calendarEvents.organizationId),
  eq(calendars.entityId, calendarEvents.calendarEntityId),
);

type CalendarChange = Partial<typeof calendars.$inferInsert> & { name?: string };

const dayMs = 86_400_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clearedLease = { syncLeaseToken: null, syncLeaseExpiresAt: null } as const;

const idTokenClaims = z.object({ email: z.string().min(1) });
function idTokenEmail(idToken: string | null) {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  return idTokenClaims.safeParse(claims).data?.email ?? null;
}

function calendarName(calendar: ProviderCalendar) {
  return (calendar.name.trim() || calendar.providerCalendarId).slice(0, 500);
}

function attendeeCount() {
  return sql<number>`(SELECT count(*)::int FROM ${calendarEventAttendees}
    WHERE ${calendarEventAttendees.organizationId} = ${calendarEvents.organizationId}
      AND ${calendarEventAttendees.eventEntityId} = ${calendarEvents.entityId}
      AND NOT ${calendarEventAttendees.isResource})`;
}

function selfResponseStatus() {
  return sql<AttendeeResponseStatus | null>`(SELECT ${calendarEventAttendees.responseStatus}
    FROM ${calendarEventAttendees}
    WHERE ${calendarEventAttendees.organizationId} = ${calendarEvents.organizationId}
      AND ${calendarEventAttendees.eventEntityId} = ${calendarEvents.entityId}
      AND ${isOwnerAttendee()}
    ORDER BY ${calendarEventAttendees.normalizedEmail}
    LIMIT 1)`;
}

export function calendarRepository(context: RepositoryContext) {
  const { db, scope } = context;
  const org = scope.organizationId;
  const { contactIdentifiers, contactInteractions, interactionParticipants } = workspaceContacts(org);
  const calendarSelection = {
    ...calendarRecord,
    ...objectProjection(calendarObject(org), [
      "name",
      "color",
      "timeZone",
      "recordsInteractions",
      "syncStatus",
      "ownerActorEntityId",
    ]),
  };
  const eventSelection = {
    ...eventRecord,
    ...eventSummaryProjection(org),
    ...objectProjection(calendarEventObject(org), [
      "description",
      "htmlLink",
      "visibility",
      "timeZone",
      "recurringEventId",
    ]),
  };

  function changed(ctx: RepositoryContext, calendarEntityId: string) {
    ctx.effects.hint(
      recordHint(org, { entityId: calendarEntityId, entityType: "calendar" }, ["detail"]),
    );
  }

  async function requireOwner(ctx: RepositoryContext) {
    const { userId } = ctx.scope;
    if (!userId) throw new AccessDeniedError();
    const actor = await ctx.requireActiveActor();
    if (actor.type !== "human" || actor.userId !== userId) throw new AccessDeniedError();
    return { userId, actorEntityId: actor.entityId };
  }

  async function requireCalendar(ctx: RepositoryContext, calendarEntityId: string) {
    await requireOwner(ctx);
    await ctx.requireAccess(calendarEntityId, "owner", { type: "calendar" });
    const [row] = await ctx.db
      .select(calendarSelection)
      .from(calendars)
      .innerJoin(calendarHeader, calendarHeaderOn)
      .where(and(eq(calendars.organizationId, org), eq(calendars.entityId, calendarEntityId)));
    if (!row) throw new AccessDeniedError();
    return row;
  }

  /** A calendar the owner has not paused or disconnected, with its effective sync status. */
  async function requireResumedCalendar(ctx: RepositoryContext, calendarEntityId: string) {
    const calendar = await requireCalendar(ctx, calendarEntityId);
    const status = effectiveSyncStatus(calendar);
    if (status === "paused" || status === "disconnected")
      throw new ValidationError("Resume the calendar first.");
    return { calendar, status };
  }

  async function changeCalendar(
    ctx: RepositoryContext,
    calendar: CalendarRow,
    change: CalendarChange,
  ) {
    if (!Object.keys(change).length) return presentCalendar(calendar);
    const { name, ...fields } = change;
    const [row] = await ctx.db
      .update(calendars)
      // The status keeps the update valid when only the name changes.
      .set({ ...fields, syncStatus: fields.syncStatus ?? calendar.syncStatus })
      .where(
        and(
          eq(calendars.organizationId, org),
          eq(calendars.entityId, calendar.entityId),
          eq(calendars.syncStatus, calendar.syncStatus),
        ),
      )
      .returning();
    if (!row) throw new ConflictError("This calendar changed. Try again.");
    if (name !== undefined && name !== calendar.name)
      await ctx.updateHeader(row.entityId, { title: name });
    changed(ctx, row.entityId);
    return presentCalendar({ ...row, name: name ?? calendar.name });
  }

  function notGmailDuplicate() {
    const window = sql.raw(`interval '${gmailDuplicateWindowMs} milliseconds'`);
    return or(
      ne(calendarEvents.kind, "from_gmail"),
      notExists(
        db
          .select({ one: sql`1` })
          .from(counterpartCalendars)
          .innerJoin(
            counterparts,
            and(
              eq(counterparts.organizationId, counterpartCalendars.organizationId),
              eq(counterparts.calendarEntityId, counterpartCalendars.entityId),
            ),
          )
          .where(
            and(
              eq(counterpartCalendars.organizationId, calendars.organizationId),
              eq(counterpartCalendars.ownerActorEntityId, calendars.ownerActorEntityId),
              gte(counterparts.startsAt, sql`${calendarEvents.startsAt} - ${window}`),
              lte(counterparts.startsAt, sql`${calendarEvents.startsAt} + ${window}`),
              eq(counterparts.allDay, calendarEvents.allDay),
              ne(counterparts.kind, "from_gmail"),
              ne(counterparts.status, "cancelled"),
              context.readable(counterparts.entityId),
            ),
          ),
      ),
    );
  }

  async function summaries(where: SQL | undefined, order: SQL[], limit?: number) {
    const query = db
      .select({
        event: eventSummaryProjection(org),
        calendar: { name: calendarHeader.title, color: calendars.color },
        attendeeCount: attendeeCount(),
        selfResponseStatus: selfResponseStatus(),
      })
      .from(calendarEvents)
      .innerJoin(eventHeader, eventHeaderOn)
      .innerJoin(calendars, eventCalendarOn)
      .innerJoin(calendarHeader, calendarHeaderOn)
      .where(
        and(
          eq(calendarEvents.organizationId, org),
          ne(calendarEvents.status, "cancelled"),
          context.readable(calendarEvents.entityId),
          notGmailDuplicate(),
          where,
        ),
      )
      .orderBy(...order);
    const rows = await (limit === undefined ? query : query.limit(limit));
    return rows.map((row): CalendarEventSummary =>
      presentEventSummary(row.event, row.calendar, row.attendeeCount, row.selfResponseStatus),
    );
  }

  return {
    async settings(): Promise<Omit<CalendarSettingsView, "providers">> {
      await requireAppEnabled(context, "calendar");
      const owner = await requireOwner(context);
      const linked = await db
        .select({
          id: account.id,
          providerId: account.providerId,
          scope: account.scope,
          idToken: account.idToken,
        })
        .from(account)
        .where(
          and(eq(account.userId, owner.userId), inArray(account.providerId, calendarProviders)),
        )
        .orderBy(asc(account.createdAt), asc(account.id));
      const owned = await db
        .select({ calendar: calendarSelection })
        .from(calendars)
        .innerJoin(calendarHeader, calendarHeaderOn)
        .innerJoin(
          entities,
          and(
            eq(entities.organizationId, calendars.organizationId),
            eq(entities.entityId, calendars.entityId),
            isNull(entities.deletedAt),
          ),
        )
        .where(
          and(
            eq(calendars.organizationId, org),
            eq(calendars.ownerActorEntityId, owner.actorEntityId),
            ne(calendars.syncStatus, "disconnected"),
          ),
        )
        .orderBy(desc(calendars.isPrimary), asc(calendarHeader.title), asc(calendars.entityId));
      const rows = owned.map((row) => row.calendar);
      const accounts = linked.flatMap((linkedAccount): CalendarAccountView[] => {
        const provider = calendarProviders.find((value) => value === linkedAccount.providerId);
        if (!provider) return [];
        const connected = rows.filter((row) => row.credentialAccountId === linkedAccount.id);
        return [
          {
            credentialAccountId: linkedAccount.id,
            provider,
            email:
              idTokenEmail(linkedAccount.idToken) ??
              connected.find((row) => row.isPrimary)?.providerCalendarId ??
              null,
            hasCalendarAccess: hasCalendarScope(provider, linkedAccount.scope),
            calendars: connected.map(presentCalendar),
          },
        ];
      });
      return {
        accounts,
        detachedCalendars: rows.filter((row) => !row.credentialAccountId).map(presentCalendar),
      };
    },

    connect(input: { credentialAccountId: string; calendars: ProviderCalendar[] }) {
      return context.transaction(async (ctx): Promise<CalendarView[]> => {
        await requireAppEnabled(ctx, "calendar");
        const owner = await requireOwner(ctx);
        const [linked] = await ctx.db
          .select({ providerId: account.providerId })
          .from(account)
          .where(and(eq(account.id, input.credentialAccountId), eq(account.userId, owner.userId)));
        if (!linked) throw new AccessDeniedError();
        const provider = calendarProviders.find((value) => value === linked.providerId);
        if (!provider) throw new ValidationError("This account has no calendars to connect.");
        const offered = new Map(input.calendars.map((value) => [value.providerCalendarId, value]));
        if (!offered.size) throw new ValidationError("Choose at least one calendar.");
        const existing = new Map(
          (
            await ctx.db
              .select(calendarSelection)
              .from(calendars)
              .innerJoin(calendarHeader, calendarHeaderOn)
              .where(
                and(
                  eq(calendars.organizationId, org),
                  eq(calendars.ownerActorEntityId, owner.actorEntityId),
                  eq(calendars.provider, provider),
                  inArray(calendars.providerCalendarId, [...offered.keys()]),
                ),
              )
          ).map((row) => [row.providerCalendarId, row]),
        );
        const now = new Date();
        const views: CalendarView[] = [];
        for (const offer of offered.values()) {
          const details = {
            name: calendarName(offer),
            color: offer.color,
            timeZone: offer.timeZone,
            isPrimary: offer.isPrimary,
            credentialAccountId: input.credentialAccountId,
          };
          const current = existing.get(offer.providerCalendarId);
          if (current) {
            const change: CalendarChange = { ...details };
            const status = effectiveSyncStatus(current);
            if (status === "disconnected" || status === "reauth_required")
              Object.assign(change, {
                ...clearedLease,
                syncStatus: "pending",
                syncCursor: null,
                syncErrorCode: null,
                nextSyncAt: now,
              });
            views.push(await changeCalendar(ctx, current, change));
            continue;
          }
          const { name, ...fields } = details;
          const entity = await ctx.createEntity("calendar", { title: name });
          await recordActivity(ctx, { entityId: entity.entityId, action: "created" }, entity);
          const [row] = await ctx.db
            .insert(calendars)
            .values({
              entityId: entity.entityId,
              organizationId: org,
              entityType: "calendar",
              ownerActorEntityId: owner.actorEntityId,
              ownerUserId: owner.userId,
              provider,
              providerCalendarId: offer.providerCalendarId,
              ...fields,
              recordsInteractions: true,
              interactionsFrom: now,
              syncWindowStart: new Date(now.getTime() - initialSyncPastDays * dayMs),
              syncStatus: "pending",
              nextSyncAt: now,
            })
            .returning()
            .catch((error: Error) =>
              mapPostgresError(error, {
                uniqueConstraint: {
                  calendars_owner_calendar_unique: "This calendar was just connected. Try again.",
                },
              }),
            );
          changed(ctx, row!.entityId);
          views.push(presentCalendar({ ...row!, name }));
        }
        return views;
      });
    },

    update(input: Omit<CalendarUpdateInput, "organizationId">) {
      return context.transaction(async (ctx) => {
        const calendar = await requireCalendar(ctx, input.calendarEntityId);
        const change: CalendarChange = {};
        if (input.recordsInteractions !== undefined)
          change.recordsInteractions = input.recordsInteractions;
        if (input.paused !== undefined && effectiveSyncStatus(calendar) === "disconnected")
          throw new ValidationError("Reconnect the calendar first.");
        if (input.paused === true)
          Object.assign(change, { ...clearedLease, syncStatus: "paused", nextSyncAt: null });
        if (input.paused === false && calendar.syncStatus === "paused")
          Object.assign(change, { syncStatus: "pending", nextSyncAt: new Date() });
        return changeCalendar(ctx, calendar, change);
      });
    },

    disconnect(input: { calendarEntityId: string }) {
      return context.transaction(async (ctx) => {
        const calendar = await requireCalendar(ctx, input.calendarEntityId);
        return changeCalendar(ctx, calendar, {
          ...clearedLease,
          syncStatus: "disconnected",
          syncCursor: null,
          nextSyncAt: null,
        });
      });
    },

    backfill(input: { calendarEntityId: string }) {
      return context.transaction(async (ctx) => {
        const { calendar } = await requireResumedCalendar(ctx, input.calendarEntityId);
        const now = new Date();
        const floor = new Date(now.getTime() - backfillPastDays * dayMs);
        const earlier = (value: Date) => (value < floor ? value : floor);
        return changeCalendar(ctx, calendar, {
          ...clearedLease,
          interactionsFrom: earlier(calendar.interactionsFrom),
          syncWindowStart: earlier(calendar.syncWindowStart),
          syncCursor: null,
          syncStatus: "pending",
          nextSyncAt: now,
        });
      });
    },

    /** Makes a syncable calendar due now. A sync that is already running is not interrupted. */
    syncNow(input: { calendarEntityId: string }) {
      return context.transaction(async (ctx) => {
        const { calendar, status } = await requireResumedCalendar(ctx, input.calendarEntityId);
        if (status === "reauth_required")
          throw new ValidationError("Reconnect the calendar first.");
        return changeCalendar(ctx, calendar, { nextSyncAt: new Date() });
      });
    },

    /** Readable calendars of every owner, for agents and other non-owner readers. */
    async list(): Promise<CalendarView[]> {
      const rows = await db
        .select({ calendar: calendarSelection })
        .from(calendars)
        .innerJoin(calendarHeader, calendarHeaderOn)
        .where(
          and(
            eq(calendars.organizationId, org),
            ne(calendars.syncStatus, "disconnected"),
            context.readable(calendars.entityId, "view", "calendar"),
          ),
        )
        .orderBy(desc(calendars.isPrimary), asc(calendarHeader.title), asc(calendars.entityId));
      return rows.map((row) => presentCalendar(row.calendar));
    },

    async events(
      input: Omit<CalendarEventRangeInput, "organizationId"> & {
        /** Part of the title, or of an attendee's name or email. */
        query?: string;
        /** Rows after this (startsAt, entityId) position, at most `take` of them. */
        page?: { after?: { at: string; id: string }; take: number };
      },
    ) {
      const from = new Date(input.from);
      const until = new Date(input.until);
      if (Number.isNaN(from.getTime()) || Number.isNaN(until.getTime()) || until <= from)
        throw new ValidationError("Choose a valid period.");
      const ids = input.calendarEntityIds;
      if (ids && !ids.length) return [];
      if (ids?.some((id) => !uuidPattern.test(id)))
        throw new ValidationError("Invalid calendar ID.");
      const query = input.query?.trim();
      const after = input.page?.after;
      return summaries(
        and(
          ne(calendars.syncStatus, "disconnected"),
          ids ? inArray(calendarEvents.calendarEntityId, ids) : undefined,
          lt(calendarEvents.startsAt, until),
          or(gt(calendarEvents.endsAt, from), gte(calendarEvents.startsAt, from)),
          query
            ? or(
                containsText(eventHeader.title, query),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(calendarEventAttendees)
                    .where(
                      and(
                        eq(calendarEventAttendees.organizationId, calendarEvents.organizationId),
                        eq(calendarEventAttendees.eventEntityId, calendarEvents.entityId),
                        or(
                          containsText(calendarEventAttendees.normalizedEmail, query),
                          containsText(
                            sql`coalesce(${calendarEventAttendees.displayName}, '')`,
                            query,
                          ),
                        ),
                      ),
                    ),
                ),
              )
            : undefined,
          after
            ? sql`(${calendarEvents.startsAt}, ${calendarEvents.entityId}) > (${after.at}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
        [asc(calendarEvents.startsAt), asc(calendarEvents.entityId)],
        input.page?.take,
      );
    },

    async event(entityId: string): Promise<CalendarEventDetail> {
      const { level } = await context.requireAccess(entityId, "view");
      const [row] = await db
        .select({
          event: eventSelection,
          calendar: calendarSelection,
          belongsToAnotherMember: belongsToAnotherMember(),
          attendeeCount: attendeeCount(),
        })
        .from(calendarEvents)
        .innerJoin(eventHeader, eventHeaderOn)
        .innerJoin(calendars, eventCalendarOn)
        .innerJoin(calendarHeader, calendarHeaderOn)
        .where(and(eq(calendarEvents.organizationId, org), eq(calendarEvents.entityId, entityId)));
      if (!row) throw new AccessDeniedError();
      const attendees = (await eventAttendees(db, org, entityId)).sort(
        (a, b) => Number(b.isOrganizer) - Number(a.isOrganizer),
      );
      const { members, contacts: matched } = await matchPeopleByEmail(
        context,
        attendees.map((attendee) => attendee.normalizedEmail),
      );
      const matches = new Map(
        [...matched].map(([email, { entityId, displayName }]) => [
          email,
          { entityId, displayName },
        ]),
      );
      const role = (attendee: (typeof attendees)[number]): AttendeeRole => {
        if (attendee.isOwner) return "self";
        if (attendee.isResource) return "resource";
        if (members.has(attendee.normalizedEmail)) return "member";
        if (attendee.responseStatus === "declined") return "declined";
        if (matches.has(attendee.normalizedEmail)) return "contact";
        return "new_contact";
      };

      const interactions = await db
        .select({
          entityId: contactInteractions.entityId,
          contactEntityId: interactionParticipants.contactEntityId,
          contactName: contactHeader.title,
        })
        .from(contactInteractions)
        .innerJoin(
          entityLinks,
          and(
            eq(entityLinks.organizationId, contactInteractions.organizationId),
            createdFromLink(contactInteractions.entityId, entityId),
          ),
        )
        .innerJoin(
          interactionParticipants,
          and(
            eq(interactionParticipants.organizationId, contactInteractions.organizationId),
            eq(interactionParticipants.interactionEntityId, contactInteractions.entityId),
          ),
        )
        .innerJoin(
          contactHeader,
          headerOn(contactHeader, {
            organizationId: interactionParticipants.organizationId,
            entityId: interactionParticipants.contactEntityId,
          }),
        )
        .where(
          and(
            eq(contactInteractions.organizationId, org),
            context.readable(contactInteractions.entityId, "view", "contact_interaction"),
          ),
        )
        .orderBy(asc(contactHeader.title), asc(contactInteractions.entityId));

      const { event, calendar } = row;
      const qualification = qualifyMeeting({
        calendar: { ...calendar, belongsToAnotherMember: row.belongsToAnotherMember },
        event,
        attendees,
        now: new Date(),
      });
      let outcome: MeetingOutcome;
      if (qualification.state === "skipped") outcome = qualification;
      else if (event.interactionsRecordedAt)
        outcome = interactions.length
          ? { state: "recorded" }
          : { state: "skipped", reason: "no_external_attendees" };
      else
        outcome = qualification.state === "eligible" ? { state: "pending" } : { state: "upcoming" };

      return {
        ...presentEventSummary(
          event,
          calendar,
          row.attendeeCount,
          attendees.find((attendee) => attendee.isOwner)?.responseStatus ?? null,
        ),
        description: event.description,
        htmlLink: event.htmlLink,
        visibility: event.visibility,
        timeZone: event.timeZone,
        provider: calendar.provider,
        attendees: attendees.map((attendee) => ({
          email: attendee.email,
          displayName: attendee.displayName,
          responseStatus: attendee.responseStatus,
          isOrganizer: attendee.isOrganizer,
          isOptional: attendee.isOptional,
          role: role(attendee),
          contact: matches.get(attendee.normalizedEmail) ?? null,
        })),
        outcome,
        interactions,
        canEdit: recordCapabilities("calendar_event", { level, archived: false }).canEdit,
      };
    },

    async contactMeetings(input: { contactEntityId: string; limit?: number }) {
      const limit = input.limit ?? 20;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50)
        throw new ValidationError("Limit must be an integer from 1 to 50.");
      await context.requireAccess(input.contactEntityId, "view", { type: "contact" });
      const identifiers = await db
        .select({
          value: contactIdentifiers.value,
          normalizedValue: contactIdentifiers.normalizedValue,
        })
        .from(contactIdentifiers)
        .where(
          and(
            eq(contactIdentifiers.organizationId, org),
            eq(contactIdentifiers.contactEntityId, input.contactEntityId),
            eq(contactIdentifiers.type, "email"),
          ),
        );
      const emails = [
        ...new Set(
          identifiers
            .map((identifier) => normalizeEmail(identifier.normalizedValue ?? identifier.value))
            .filter(Boolean),
        ),
      ];
      if (!emails.length) return [];
      return summaries(
        exists(
          db
            .select({ one: sql`1` })
            .from(calendarEventAttendees)
            .where(
              and(
                eq(calendarEventAttendees.organizationId, calendarEvents.organizationId),
                eq(calendarEventAttendees.eventEntityId, calendarEvents.entityId),
                inArray(calendarEventAttendees.normalizedEmail, emails),
              ),
            ),
        ),
        [desc(calendarEvents.startsAt), desc(calendarEvents.entityId)],
        limit,
      );
    },

    async interactionSourceEvents(
      interactionEntityIds: string[],
    ): Promise<Record<string, InteractionSourceEvent>> {
      const ids = [...new Set(interactionEntityIds)];
      if (!ids.length) return {};
      if (ids.some((id) => !uuidPattern.test(id)))
        throw new ValidationError("Invalid interaction ID.");
      const rows = await db
        .select({
          interactionId: entityLinks.sourceEntityId,
          entityId: calendarEvents.entityId,
          title: eventHeader.title,
          startsAt: calendarEvents.startsAt,
        })
        .from(entityLinks)
        .innerJoin(
          calendarEvents,
          and(
            eq(calendarEvents.organizationId, entityLinks.organizationId),
            eq(calendarEvents.entityId, entityLinks.targetEntityId),
          ),
        )
        .innerJoin(eventHeader, eventHeaderOn)
        .where(
          and(
            eq(entityLinks.organizationId, org),
            // An interaction recorded from a meeting is created from each copy of its event.
            eq(entityLinks.relationType, "created_from"),
            inArray(entityLinks.sourceEntityId, ids),
            context.readable(entityLinks.sourceEntityId, "view", "contact_interaction"),
            context.readable(calendarEvents.entityId),
          ),
        )
        .orderBy(asc(calendarEvents.startsAt), asc(calendarEvents.entityId));
      const result: Record<string, InteractionSourceEvent> = {};
      for (const row of rows) {
        const { interactionId } = row;
        if (result[interactionId]) continue;
        result[interactionId] = {
          entityId: row.entityId,
          title: row.title,
          startsAt: row.startsAt.toISOString(),
        };
      }
      return result;
    },
  };
}
