import {
  calendarProviders,
  calendarEventActivityFields,
  calendarSyncIntervalMs,
  type CalendarProvider,
  type ProviderCalendarAttendee,
  type ProviderCalendarEvent,
  type ProviderSyncResult,
} from "@substrate/contracts/calendar";
import { newId } from "@substrate/contracts/ids";
import { recordHint } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { account } from "../../core/authentication/schema";
import { normalizeEmail } from "../../core/contacts/email";
import { commit, effectsFor, type Committed } from "../../core/effects";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { readObjectValues } from "../../core/objects";
import { appEnabledCondition } from "../../core/permissions/app-visibility";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { recordActivities } from "../activity/activity";
import { completionGates } from "./completion/queries";
import { calendarEventObject } from "./objects";
import { eventHeader, eventHeaderOn } from "./record";
import { calendarEventAttendees, calendarEvents, calendars } from "./schema";
import { hasCalendarScope } from "./scope";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { alias, type PgSelect } from "drizzle-orm/pg-core";

export interface CalendarSyncClaim {
  organizationId: string;
  calendarEntityId: string;
  ownerUserId: string;
  ownerActorEntityId: string;
  credentialAccountId: string;
  provider: CalendarProvider;
  providerCalendarId: string;
  syncCursor: string | null;
  syncWindowStart: Date;
  leaseToken: string;
  /**
   * The run is due only by the regular schedule: the last run succeeded and nobody asked for a
   * sync since. Open views hear of such a run only when it changes events.
   */
  scheduled: boolean;
}

/** The claim of a calendar row that holds `leaseToken`, or null when it has no credential. */
export function calendarSyncClaim(
  row: typeof calendars.$inferSelect,
  leaseToken: string,
): CalendarSyncClaim | null {
  if (!row.credentialAccountId) return null;
  return {
    organizationId: row.organizationId,
    calendarEntityId: row.entityId,
    ownerUserId: row.ownerUserId,
    ownerActorEntityId: row.ownerActorEntityId,
    credentialAccountId: row.credentialAccountId,
    provider: row.provider,
    providerCalendarId: row.providerCalendarId,
    syncCursor: row.syncCursor,
    syncWindowStart: row.syncWindowStart,
    leaseToken,
    scheduled:
      row.syncStatus === "active" &&
      row.syncErrorCode === null &&
      row.lastSyncedAt !== null &&
      row.nextSyncAt?.getTime() === row.lastSyncedAt.getTime() + calendarSyncIntervalMs,
  };
}

export type CalendarSyncFailure = "retry" | "reauth_required" | "reset";

const syncableStatuses = ["pending", "active", "error"] as const;
const retryDelayMs = 15 * 60_000;
// Keeps each statement well below PostgreSQL's 65,535 bind parameters.
const chunkSize = 500;
const updatedEventFields = [
  "icalUid",
  "recurringEventId",
  "kind",
  "status",
  "description",
  "location",
  "conferenceUrl",
  "htmlLink",
  "visibility",
  "startsAt",
  "endsAt",
  "allDay",
  "timeZone",
  "providerUpdatedAt",
  "syncGeneration",
] as const satisfies readonly (keyof typeof calendarEvents.$inferInsert)[];
const updatedAttendeeFields = [
  "email",
  "displayName",
  "responseStatus",
  "isOrganizer",
  "isSelf",
  "isOptional",
  "isResource",
] as const satisfies readonly (keyof typeof calendarEventAttendees.$inferInsert)[];

/** Entity titles hold at most 500 characters; providers allow longer event titles. */
function eventTitle(event: ProviderCalendarEvent) {
  return Array.from(event.title).slice(0, 500).join("");
}

function chunks<T>(values: T[]) {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += chunkSize)
    result.push(values.slice(index, index + chunkSize));
  return result;
}

function eventFields(prefix: string) {
  return sql.raw(
    `(${updatedEventFields.map((field) => `${prefix}."${calendarEvents[field].name}"`).join(", ")})`,
  );
}

function excluded(column: AnyColumn) {
  return sql.raw(`excluded."${column.name}"`);
}

function calendarChanged(db: DatabaseExecutor, organizationId: string, calendarEntityId: string) {
  effectsFor(db).hint(
    recordHint(organizationId, { entityId: calendarEntityId, entityType: "calendar" }, ["detail"]),
  );
}

function leaseHeld(claim: CalendarSyncClaim, now: Date) {
  return and(
    eq(calendars.organizationId, claim.organizationId),
    eq(calendars.entityId, claim.calendarEntityId),
    eq(calendars.syncLeaseToken, claim.leaseToken),
    gt(calendars.syncLeaseExpiresAt, now),
    inArray(calendars.syncStatus, syncableStatuses),
  );
}

const calendarEntity = alias(entities, "calendar_entity");
const ownerEntity = alias(entities, "owner_entity");

/** Adds the joins that `syncableCalendar` needs to a query of `calendars`. */
function withCalendarOwner<T extends PgSelect>(query: T) {
  return query
    .innerJoin(
      calendarEntity,
      and(
        eq(calendarEntity.organizationId, calendars.organizationId),
        eq(calendarEntity.entityId, calendars.entityId),
        isNull(calendarEntity.deletedAt),
      ),
    )
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, calendars.organizationId),
        eq(actors.entityId, calendars.ownerActorEntityId),
      ),
    )
    .innerJoin(
      ownerEntity,
      and(
        eq(ownerEntity.organizationId, actors.organizationId),
        eq(ownerEntity.entityId, actors.entityId),
        isNull(ownerEntity.deletedAt),
      ),
    );
}

/** A connected calendar of an active owner, with the calendar app enabled. */
function syncableCalendar() {
  return and(
    inArray(calendars.syncStatus, syncableStatuses),
    isNotNull(calendars.credentialAccountId),
    activeActorCondition(),
    appEnabledCondition(calendars.organizationId, "calendar"),
  );
}

/**
 * When calendar work is next due, in one read: the earliest sync that claimCalendarSync could take
 * (after any lease ends), or the next end of a meeting that claimEndedMeetings could return. Null
 * when neither is scheduled.
 */
export async function nextCalendarWorkAt(db: DatabaseExecutor, now = new Date()) {
  const nextSync = withCalendarOwner(
    db
      .select({ at: sql`min(GREATEST(${calendars.nextSyncAt}, ${calendars.syncLeaseExpiresAt}))` })
      .from(calendars)
      .$dynamic(),
  ).where(and(syncableCalendar(), isNotNull(calendars.nextSyncAt)));
  const nextEnd = db
    .select({ endsAt: calendarEvents.endsAt })
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.organizationId, calendars.organizationId),
        eq(calendarEvents.calendarEntityId, calendars.entityId),
        // The predicate of calendar_events_completion_idx, as in endedMeetingsQuery.
        sql`${calendarEvents.interactionsRecordedAt} IS NULL AND ${calendarEvents.kind} = 'default' AND ${calendarEvents.status} <> 'cancelled'`,
        gt(calendarEvents.endsAt, now),
        completionGates(),
      ),
    )
    .orderBy(asc(calendarEvents.endsAt))
    .limit(1)
    .as("next_end");
  const nextMeeting = db
    .select({ at: sql`min(${nextEnd.endsAt})` })
    .from(calendars)
    .innerJoinLateral(nextEnd, sql`true`)
    .where(eq(calendars.recordsInteractions, true));
  const [row] = await db.execute<{ at: string | Date | null }>(
    sql`SELECT LEAST((${nextSync}), (${nextMeeting})) AS at`,
  );
  return row?.at ? new Date(row.at) : null;
}

/**
 * Claims one due calendar across organizations with a new lease, in one statement. The owner must
 * still be an active member, the calendar app enabled, and the calendar connected.
 */
export async function claimCalendarSync(
  db: DatabaseExecutor,
  { leaseMs, now = new Date() }: { leaseMs: number; now?: Date },
): Promise<Committed<CalendarSyncClaim | null>> {
  if (!Number.isInteger(leaseMs) || leaseMs < 1)
    throw new ValidationError("The lease must be a positive number of milliseconds.");
  const candidate = db.$with("candidate").as(
    withCalendarOwner(
      db
        .select({ entityId: sql<string>`${calendars.entityId}`.as("candidate_entity_id") })
        .from(calendars)
        .$dynamic(),
    )
      .where(
        and(
          syncableCalendar(),
          lte(calendars.nextSyncAt, now),
          or(isNull(calendars.syncLeaseExpiresAt), lte(calendars.syncLeaseExpiresAt, now)),
        ),
      )
      .orderBy(asc(calendars.nextSyncAt))
      .limit(1)
      .for("update", { of: calendars, skipLocked: true }),
  );
  const leaseToken = crypto.randomUUID();
  const [row] = await db
    .with(candidate)
    .update(calendars)
    .set({ syncLeaseToken: leaseToken, syncLeaseExpiresAt: new Date(now.getTime() + leaseMs) })
    .from(candidate)
    .where(eq(calendars.entityId, candidate.entityId))
    .returning();
  const claim = row && calendarSyncClaim(row, leaseToken);
  if (!claim) return { result: null, hints: [] };
  return {
    result: claim,
    hints: claim.scheduled
      ? []
      : [
          recordHint(
            claim.organizationId,
            { entityId: claim.calendarEntityId, entityType: "calendar" },
            ["detail"],
          ),
        ],
  };
}

function eventValues(
  claim: CalendarSyncClaim,
  entityId: string,
  event: ProviderCalendarEvent,
  generation: number,
): typeof calendarEvents.$inferInsert {
  const startsAt = new Date(event.startsAt);
  const endsAt = new Date(event.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()))
    throw new ValidationError(`Event ${event.providerEventId} has an invalid time.`);
  const providerUpdatedAt = event.providerUpdatedAt ? new Date(event.providerUpdatedAt) : null;
  return {
    entityId,
    organizationId: claim.organizationId,
    entityType: "calendar_event",
    calendarEntityId: claim.calendarEntityId,
    providerEventId: event.providerEventId,
    icalUid: event.icalUid,
    recurringEventId: event.recurringEventId,
    kind: event.kind,
    status: event.status,
    description: event.description,
    location: event.location,
    conferenceUrl: event.conferenceUrl,
    htmlLink: event.htmlLink,
    visibility: event.visibility,
    startsAt,
    endsAt: endsAt < startsAt ? startsAt : endsAt,
    allDay: event.allDay,
    timeZone: event.timeZone,
    providerUpdatedAt:
      providerUpdatedAt && !Number.isNaN(providerUpdatedAt.getTime()) ? providerUpdatedAt : null,
    syncGeneration: generation,
  };
}

function attendeeValues(
  organizationId: string,
  eventEntityId: string,
  attendees: ProviderCalendarAttendee[],
): (typeof calendarEventAttendees.$inferInsert)[] {
  const rows = new Map<string, typeof calendarEventAttendees.$inferInsert>();
  for (const attendee of attendees) {
    const normalizedEmail = normalizeEmail(attendee.email);
    if (!normalizedEmail || rows.has(normalizedEmail)) continue;
    rows.set(normalizedEmail, {
      organizationId,
      eventEntityId,
      email: attendee.email.trim(),
      normalizedEmail,
      displayName: attendee.displayName,
      responseStatus: attendee.responseStatus,
      isOrganizer: attendee.isOrganizer,
      isSelf: attendee.isSelf,
      isOptional: attendee.isOptional,
      isResource: attendee.isResource,
    });
  }
  return [...rows.values()];
}

async function writeCalendarSync(
  db: DatabaseExecutor,
  {
    claim,
    result,
    now = new Date(),
  }: { claim: CalendarSyncClaim; result: ProviderSyncResult; now?: Date },
) {
  const [calendar] = await db
    .update(calendars)
    .set({
      syncGeneration: sql`${calendars.syncGeneration} + ${result.fullSync ? 1 : 0}`,
      syncCursor: result.nextCursor,
      syncStatus: "active",
      lastSyncedAt: now,
      nextSyncAt: new Date(now.getTime() + calendarSyncIntervalMs),
      syncErrorCode: null,
      syncLeaseToken: null,
      syncLeaseExpiresAt: null,
    })
    .where(leaseHeld(claim, now))
    .returning({ generation: calendars.syncGeneration });
  if (!calendar) return { committed: false };
  const { generation } = calendar;
  const { organizationId, calendarEntityId } = claim;
  const ofCalendar = and(
    eq(calendarEvents.organizationId, organizationId),
    eq(calendarEvents.calendarEntityId, calendarEntityId),
  );

  const incoming = new Map(result.events.map((event) => [event.providerEventId, event]));
  const definition = calendarEventObject(organizationId);
  type EventField = (typeof calendarEventActivityFields)[number];
  const eventChanges = new Map<string, { fields: Set<EventField>; previousStatus: string }>();
  const existing = new Map<string, string>();
  for (const ids of chunks([...incoming.keys()])) {
    const values = ids.map((id) => {
      const event = incoming.get(id)!;
      return {
        providerEventId: id,
        ...readObjectValues(
          definition,
          { ...eventValues(claim, "", event, generation), title: eventTitle(event) },
          calendarEventActivityFields,
        ),
      };
    });
    // Compare in PostgreSQL: the worker needs field names, not copies of old provider content.
    const changedFields = sql<EventField[]>`array_remove(ARRAY[${sql.join(
      calendarEventActivityFields.map((fieldId) => {
        const column = definition.fields[fieldId].binding.select;
        const value = sql`incoming_event.value ->> ${fieldId}`;
        let typed = value;
        if (fieldId === "startsAt" || fieldId === "endsAt") typed = sql`(${value})::timestamptz`;
        else if (fieldId === "allDay") typed = sql`(${value})::boolean`;
        return sql`CASE WHEN ${column} IS DISTINCT FROM ${typed} THEN ${fieldId}::text END`;
      }),
      sql`, `,
    )}], NULL)`;
    const rows = await db
      .select({
        providerEventId: calendarEvents.providerEventId,
        entityId: calendarEvents.entityId,
        previousStatus: calendarEvents.status,
        changedFields,
      })
      .from(calendarEvents)
      .innerJoin(eventHeader, eventHeaderOn)
      .innerJoin(
        sql`jsonb_array_elements(${JSON.stringify(values)}::jsonb) AS incoming_event(value)`,
        sql`${calendarEvents.providerEventId} = incoming_event.value ->> 'providerEventId'`,
      )
      .where(ofCalendar);
    for (const row of rows) {
      existing.set(row.providerEventId, row.entityId);
      eventChanges.set(row.entityId, {
        fields: new Set(row.changedFields),
        previousStatus: row.previousStatus,
      });
    }
  }
  const created = [...incoming.keys()].flatMap((id) =>
    existing.has(id) ? [] : [[id, newId()] as const],
  );
  let changed = created.length > 0;
  for (const rows of chunks(created))
    await db.insert(entities).values(
      rows.map(([providerEventId, entityId]) => ({
        entityId,
        organizationId,
        entityType: "calendar_event" as const,
        accessEntityId: calendarEntityId,
        title: eventTitle(incoming.get(providerEventId)!),
        createdByActorEntityId: claim.ownerActorEntityId,
      })),
    );
  const owner = new RepositoryContext(db, {
    organizationId,
    actorEntityId: claim.ownerActorEntityId,
  });
  for (const rows of chunks(created))
    await recordActivities(
      owner,
      rows.map(([, entityId]) => ({ entityId, action: "created" as const })),
      rows.map(([, entityId]) => ({
        entityId,
        entityType: "calendar_event" as const,
        accessEntityId: calendarEntityId,
      })),
    );
  for (const rows of chunks([...existing])) {
    const renamed = await db.execute(sql`
      UPDATE ${entities} AS e SET title = v.title
      FROM (VALUES ${sql.join(
        rows.map(
          ([providerEventId, entityId]) =>
            sql`(${entityId}::uuid, ${eventTitle(incoming.get(providerEventId)!)})`,
        ),
        sql`, `,
      )}) AS v (entity_id, title)
      WHERE e.organization_id = ${organizationId} AND e.entity_id = v.entity_id
        AND e.title IS DISTINCT FROM v.title
      RETURNING e.entity_id`);
    changed ||= renamed.length > 0;
  }
  const entityIds = new Map([...existing, ...created]);

  const values = [...incoming.values()].map((event) =>
    eventValues(claim, entityIds.get(event.providerEventId)!, event, generation),
  );
  for (const rows of chunks(values)) {
    const written = await db
      .insert(calendarEvents)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          calendarEvents.organizationId,
          calendarEvents.calendarEntityId,
          calendarEvents.providerEventId,
        ],
        set: Object.fromEntries(
          updatedEventFields.map((field) => [field, excluded(calendarEvents[field])]),
        ),
        setWhere: sql`${eventFields(`"calendar_events"`)} IS DISTINCT FROM ${eventFields("excluded")}`,
      })
      .returning({ entityId: calendarEvents.entityId });
    changed ||= written.length > 0;
  }

  const attendees = [...incoming.values()].flatMap((event) =>
    attendeeValues(organizationId, entityIds.get(event.providerEventId)!, event.attendees),
  );
  for (const ids of chunks([...entityIds.values()])) {
    const chunk = new Set(ids);
    const kept = attendees.flatMap((row) =>
      chunk.has(row.eventEntityId)
        ? [{ event: row.eventEntityId, email: row.normalizedEmail }]
        : [],
    );
    const removed = await db
      .delete(calendarEventAttendees)
      .where(
        and(
          eq(calendarEventAttendees.organizationId, organizationId),
          inArray(calendarEventAttendees.eventEntityId, ids),
          sql`NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(kept)}::jsonb) AS kept(event uuid, email text)
            WHERE kept.event = ${calendarEventAttendees.eventEntityId} AND kept.email = ${calendarEventAttendees.normalizedEmail})`,
        ),
      )
      .returning({ email: calendarEventAttendees.normalizedEmail });
    changed ||= removed.length > 0;
  }
  const attendee = (prefix: string) =>
    sql.raw(
      `(${updatedAttendeeFields.map((field) => `${prefix}."${calendarEventAttendees[field].name}"`).join(", ")})`,
    );
  for (const rows of chunks(attendees)) {
    const written = await db
      .insert(calendarEventAttendees)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          calendarEventAttendees.organizationId,
          calendarEventAttendees.eventEntityId,
          calendarEventAttendees.normalizedEmail,
        ],
        set: Object.fromEntries(
          updatedAttendeeFields.map((field) => [field, excluded(calendarEventAttendees[field])]),
        ),
        setWhere: sql`${attendee(`"calendar_event_attendees"`)} IS DISTINCT FROM ${attendee("excluded")}`,
      })
      .returning({ email: calendarEventAttendees.normalizedEmail });
    changed ||= written.length > 0;
  }

  const notCancelled = ne(calendarEvents.status, "cancelled");
  async function cancelEvents(where: SQL | undefined) {
    const candidates = db.$with("cancelled_events").as(
      db
        .select({
          entityId: calendarEvents.entityId,
          status: calendarEvents.status,
        })
        .from(calendarEvents)
        .where(and(ofCalendar, where, notCancelled)),
    );
    const cancelled = await db
      .with(candidates)
      .update(calendarEvents)
      .set({ status: "cancelled", syncGeneration: generation })
      .from(candidates)
      .where(and(ofCalendar, eq(calendarEvents.entityId, candidates.entityId), notCancelled))
      .returning({
        entityId: calendarEvents.entityId,
        previousStatus: candidates.status,
      });
    for (const row of cancelled) {
      const change = eventChanges.get(row.entityId);
      if (change) {
        if (change.previousStatus === "cancelled") change.fields.delete("status");
        else change.fields.add("status");
      } else
        eventChanges.set(row.entityId, {
          fields: new Set(["status"]),
          previousStatus: row.previousStatus,
        });
    }
    changed ||= cancelled.length > 0;
  }
  for (const ids of chunks([...new Set(result.cancelledEventIds)])) {
    await cancelEvents(inArray(calendarEvents.providerEventId, ids));
  }

  // A full sync omits cancelled and deleted events.
  if (result.fullSync) await cancelEvents(lt(calendarEvents.syncGeneration, generation));

  const updates = [...eventChanges].flatMap(([entityId, { fields }]) => {
    const changedFields = [...fields];
    return changedFields.length
      ? [{ entityId, action: "updated" as const, changedFields, objectOnly: true }]
      : [];
  });
  for (const rows of chunks(updates))
    await recordActivities(
      owner,
      rows,
      rows.map(({ entityId }) => ({
        entityId,
        entityType: "calendar_event" as const,
        accessEntityId: calendarEntityId,
      })),
      () => [],
    );

  if (!claim.scheduled || result.fullSync || changed)
    calendarChanged(db, organizationId, calendarEntityId);
  return { committed: true };
}

/**
 * Stores one sync run's events and cursor in one transaction, if the claim's lease is still held.
 * A lost lease writes nothing and returns `committed: false`.
 */
export function commitCalendarSync(
  db: DatabaseExecutor,
  input: { claim: CalendarSyncClaim; result: ProviderSyncResult; now?: Date },
): Promise<Committed<{ committed: boolean }>> {
  return commit(db, (tx) => writeCalendarSync(tx, input));
}

async function writeCalendarSyncFailure(
  db: DatabaseExecutor,
  {
    claim,
    outcome,
    errorCode,
    now = new Date(),
  }: { claim: CalendarSyncClaim; outcome: CalendarSyncFailure; errorCode: string; now?: Date },
) {
  let change: Partial<typeof calendars.$inferInsert>;
  if (outcome === "retry")
    change = {
      syncStatus: "error",
      syncErrorCode: errorCode,
      nextSyncAt: new Date(now.getTime() + retryDelayMs),
    };
  else if (outcome === "reauth_required")
    change = { syncStatus: "reauth_required", syncErrorCode: errorCode, nextSyncAt: null };
  else change = { syncStatus: "pending", syncCursor: null, syncErrorCode: null, nextSyncAt: now };
  change.syncLeaseToken = null;
  change.syncLeaseExpiresAt = null;
  const [row] = await db
    .update(calendars)
    .set(change)
    .where(leaseHeld(claim, now))
    .returning({ entityId: calendars.entityId });
  if (!row) return { committed: false };
  calendarChanged(db, claim.organizationId, claim.calendarEntityId);
  return { committed: true };
}

/**
 * Resumes the calendars that stopped for lost access, in every organization, once their account
 * is linked again with calendar access. Calendars the owner paused or disconnected stay as they are.
 */
export function resumeRelinkedCalendars(
  db: DatabaseExecutor,
  { credentialAccountId, now = new Date() }: { credentialAccountId: string; now?: Date },
): Promise<Committed<{ resumed: number }>> {
  return commit(db, async (tx) => {
    const [linked] = await tx
      .select({ userId: account.userId, providerId: account.providerId, scope: account.scope })
      .from(account)
      .where(eq(account.id, credentialAccountId));
    const provider = calendarProviders.find((value) => value === linked?.providerId);
    if (!linked || !provider || !hasCalendarScope(provider, linked.scope)) return { resumed: 0 };
    const rows = await tx
      .update(calendars)
      .set({
        syncStatus: "pending",
        syncCursor: null,
        syncErrorCode: null,
        nextSyncAt: now,
        syncLeaseToken: null,
        syncLeaseExpiresAt: null,
      })
      .where(
        and(
          eq(calendars.credentialAccountId, credentialAccountId),
          eq(calendars.ownerUserId, linked.userId),
          eq(calendars.syncStatus, "reauth_required"),
        ),
      )
      .returning({ organizationId: calendars.organizationId, entityId: calendars.entityId });
    for (const row of rows) calendarChanged(tx, row.organizationId, row.entityId);
    return { resumed: rows.length };
  });
}

/** Records a failed sync run and releases its lease, if the lease is still held. */
export function failCalendarSync(
  db: DatabaseExecutor,
  input: { claim: CalendarSyncClaim; outcome: CalendarSyncFailure; errorCode: string; now?: Date },
): Promise<Committed<{ committed: boolean }>> {
  return commit(db, (tx) => writeCalendarSyncFailure(tx, input));
}
